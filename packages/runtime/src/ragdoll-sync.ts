import { parseRagdollProperties, type RagdollBonePose, type RagdollProperties, type Transform } from "@haptic/core";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import type { Actor, ActorComponent, World, WorldChangeObserver } from "@haptic/object-model";
import { RagdollPhysics, type Vec3 } from "@haptic/physics";
import { actorParentGuid, composeActorWorldTransforms, WorldTransformComposer } from "./actor-world-transform";
import { componentLabel } from "./component-label";
import { blendPhysicsPose } from "./physics-interpolation";
import { actorLocalPhysicsTransform, type PhysicsPoseTracker, type PhysicsWorldSync } from "./physics-sync";
import { sameDescriptor } from "./physics-preparation";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import { componentOwners } from "./world-component-index";

type CapturedPose = Extract<ControlMessage, { type: "ragdollPoseCaptured" }>;
type BonePoseCommand = Extract<CommandMessage, { type: "setRagdollPose" }>;
/** Doubles per bone in a pose buffer: world position (3) and rotation (4). */
const BONE = 7;

interface RagdollHost {
  world: World;
  physics: () => PhysicsWorldSync;
  /** Display interpolation: told before a step writes a ragdoll's root pose to its actor. */
  interpolation?: PhysicsPoseTracker;
  slot: (actor: Actor) => number | undefined;
  eligible: (actor: Actor) => boolean;
  deferNative: boolean;
  emit: (command: CommandMessage) => void;
  error: (error: Error) => void;
}

interface RagdollState {
  actor: Actor;
  component: ActorComponent;
  descriptor: readonly unknown[];
  properties: RagdollProperties | null;
  slotId: number;
  requestId: string;
  phase: "pending" | "active" | "failed";
  physics: RagdollPhysics | null;
  pendingImpulse: Vec3;
  offset: Vec3;
  rotation: Transform["rotation"];
  /** The actor's local position as physics or its display last wrote it. */
  at: Vec3;
  /** While active: the bone poses of the previous and the latest step, and the shown blend. */
  bones: BoneHistory | null;
}

/** `BONE` doubles per bone, in `RagdollPhysics.readPoseInto` order (the captured pose's). */
interface BoneHistory {
  rootIndex: number;
  prev: Float64Array;
  curr: Float64Array;
  /** What the renderer was last sent: the payload of `command`, which every frame reuses. */
  shown: Float64Array;
  command: BonePoseCommand;
  /** `prev` and `curr` differ. */
  moving: boolean;
  /** The history changed since `shown` was computed. */
  changed: boolean;
  /** The `alpha` `shown` was computed at. */
  shownAlpha: number;
  /** The next step starts the history, and its root's, at its own pose: activation, a script write, a reparent. */
  snap: boolean;
}

/**
 * Renderer captures animation; only the worker creates and steps ragdoll bodies.
 *
 * Bones are shown like physics bodies ([`PhysicsInterpolation`](./physics-interpolation.ts)): each step's
 * `afterStep` shifts an active ragdoll's two-step bone history and writes its root to the actor through that
 * interpolation, and `present(alpha)` (right after the bodies' present, same `alpha`) sends the blended bones as one
 * `setRagdollPose` per frame, only when the history or `alpha` changed, so a resting ragdoll sends nothing. Physics,
 * constraints, contacts and queries keep the bodies' true poses. A script write, reparent or Scene Layer change of
 * the actor and `settle()` snap the bones; the next step snaps the root with them.
 */
export class RagdollWorldSync implements RuntimeSubsystem {
  private readonly states = new Map<Actor, RagdollState>();
  /** States with simulated bones, for the per-step and per-frame passes (no Map iterator per frame). */
  private readonly active: RagdollState[] = [];
  private sequence = 0;
  private readonly host: RagdollHost;
  private unsubscribe: (() => void) | null = null;
  private readonly rootPosition = { x: 0, y: 0, z: 0 };
  private readonly observer: WorldChangeObserver = {
    onActorTransformChanged: (actor, source) => {
      if (this.active.length === 0) return;
      if (source === "script") {
        if (!this.onlyTurned(actor)) this.snapActor(actor);
        return;
      }
      const at = this.states.get(actor)?.at;
      if (at) copyPosition(actor.transform.position, at);
    },
    onActorParentChanged: (actor) => { if (this.active.length > 0) this.snapActor(actor); },
    onActorLayerChanged: (actor) => { if (this.active.length > 0) this.snapActor(actor); },
  };

  constructor(host: RagdollHost) {
    this.host = host;
  }

  /** The live actor by guid, as the World's own registry answers it; no per-call index over every actor. */
  private readonly findActor = (guid: string): Actor | undefined => this.host.world.findActor(guid);

  /** The lists of a pass that is not inside another: writing a ragdoll's status refreshes its component, which syncs again. */
  private readonly kept = newPass();
  /** The pass under way. */
  private pass: RagdollPass | null = null;
  /** The source of the ragdoll under way (`describeSource`): compared, or copied, at once. */
  private readonly described: unknown[] = [];
  private readonly letGoUnlisted = (state: RagdollState, actor: Actor): void => { if (!this.pass!.actors.includes(actor)) this.letGo(state); };

  sync(): void {
    const outer = this.pass;
    this.pass = outer ? newPass() : this.kept;
    try { this.syncPass(this.pass); } finally { this.pass = outer; }
  }

  private syncPass({ actors, components, counts, scales }: RagdollPass): void {
    const owners = componentOwners(this.host.world, "RagdollComponent");
    // A world without ragdolls allocates nothing per tick.
    if (owners.length === 0 && this.states.size === 0) return;
    actors.length = components.length = counts.length = 0;
    for (let index = 0; index < owners.length; index += 1) {
      const actor = owners[index]!;
      if (actor.destroyed || !this.host.eligible(actor)) continue;
      let component: ActorComponent | undefined;
      let count = 0;
      for (let at = 0; at < actor.components.length; at += 1) {
        const entry = actor.components[at]!;
        if (entry.classId !== "RagdollComponent" || entry.destroyed || entry.owner !== actor || entry.getVariable("enabled") !== true) continue;
        component ??= entry;
        count++;
      }
      if (!component || actors.includes(actor)) continue;
      actors.push(actor);
      components.push(component);
      counts.push(count);
    }
    this.states.forEach(this.letGoUnlisted);
    // Only ragdoll owners are scanned, with enabled state read live, and unrelated actor
    // transforms stay untouched. Disabled ragdolls need no hierarchy preparation.
    if (!actors.length) return;
    const transforms = scales.compose(this.findActor, actors);
    for (let index = 0; index < actors.length; index += 1) {
      const actor = actors[index]!, component = components[index]!, count = counts[index]!;
      const old = this.states.get(actor);
      const slotId = this.host.slot(actor);
      if (slotId === undefined) continue;
      const scale = transforms.get(actor.guid)?.scale ?? actor.transform.scale;
      describeSource(actor, component, scale, this.described);
      if (old?.component === component && old.slotId === slotId && sameDescriptor(old.descriptor, this.described)) {
        // Scripts may have been replaced since the bones were created.
        if (old.physics) this.host.physics().refreshContactReporting(actor);
        // A pending request waits for the renderer without a tick deadline: simulation keeps
        // ticking while the renderer still loads the Model or holds frames that do not animate,
        // and the renderer reports every capture failure itself.
        continue;
      }
      if (old) this.letGo(old);
      const state: RagdollState = {
        actor, component, descriptor: this.described.slice(), slotId,
        requestId: `ragdoll:${++this.sequence}:${actor.guid}:${component.guid}`,
        properties: null, phase: "pending", physics: null,
        pendingImpulse: { x: 0, y: 0, z: 0 },
        offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, at: { x: 0, y: 0, z: 0 }, bones: null,
      };
      this.states.set(actor, state);
      component.setVariable("status", "pending");
      try {
        if (count > 1) throw new Error("An actor can have only one enabled RagdollComponent");
        state.properties = parseRagdollProperties(Object.fromEntries(component.variables));
        if (actor.sceneLayerId || this.host.physics().getBackend().kind !== "3d") throw new Error("Skeletal ragdolls require a 3D physics world");
        if (!this.host.physics().getBackend().supportsConstraints) {
          if (this.host.deferNative) {
            this.states.delete(actor);
            continue;
          }
          throw new Error("Skeletal ragdolls require the native Havok physics backend");
        }
        if (![scale.x, scale.y, scale.z].every((value) => Number.isFinite(value) && value > 0)) {
          throw new Error("Ragdoll actor scale must be finite and positive");
        }
        this.host.emit({ type: "captureRagdollPose", slotId, requestId: state.requestId, boneNames: state.properties.boneNames });
      } catch (error) { this.fail(state, error); }
    }
  }

  accept(message: CapturedPose): void {
    // Recheck authored enable/model state before accepting an asynchronous reply.
    this.sync();
    const state = [...this.states.values()].find((entry) => entry.slotId === message.slotId && entry.requestId === message.requestId);
    if (!state || !state.properties || !this.host.eligible(state.actor)) return;
    if (message.error && state.phase !== "failed") {
      this.fail(state, new Error(message.error));
      return;
    }
    if (state.phase !== "pending") return;
    if (!message.bones) {
      this.fail(state, new Error(message.error || "No skeletal pose was captured"));
      return;
    }
    let physics: RagdollPhysics | null = null;
    try {
      const sync = this.host.physics();
      const initialVelocity = sync.getActorVelocity(state.actor) ?? undefined;
      const transform = composeActorWorldTransforms(this.findActor, [state.actor]).get(state.actor.guid)!;
      const bodies = movedBones(message.bones, message.actorPosition, transform.position);
      physics = new RagdollPhysics(sync.getBackend(), state.actor.guid, state.requestId, bodies,
        { ...state.properties, ...sync.collisionFilter(state.properties, state.component.getVariable("collisionPreset")) },
        initialVelocity,
        sync.claimContactReporting(state.actor));
      if (!sync.isActorCollisionEnabled(state.actor)) physics.setCollisionEnabled(false);
      physics.addImpulse(state.pendingImpulse);
      state.pendingImpulse = { x: 0, y: 0, z: 0 };
      const bones = physics.readPose();
      const root = bones.find((bone) => bone.name === physics!.rootBoneName);
      if (!root) throw new Error("The ragdoll has no root bone pose");
      state.offset = { x: transform.position.x - root.position.x, y: transform.position.y - root.position.y, z: transform.position.z - root.position.z };
      state.rotation = { ...transform.rotation };
      copyPosition(state.actor.transform.position, state.at);
      this.host.physics().suppressActorBody(state.actor, true);
      const shown = new Float64Array(physics.boneCount * BONE);
      physics.readPoseInto(shown, true);
      state.bones = {
        rootIndex: physics.rootIndex, prev: shown.slice(), curr: shown.slice(), shown,
        command: { type: "setRagdollPose", slotId: state.slotId, requestId: state.requestId, poses: shown },
        moving: false, changed: false, shownAlpha: 1, snap: true,
      };
      state.physics = physics;
      state.phase = "active";
      this.active.push(state);
      this.unsubscribe ??= this.host.world.addChangeObserver(this.observer);
      state.component.setVariable("status", "active");
      this.host.emit(state.bones.command);
    } catch (error) {
      physics?.dispose();
      this.fail(state, error);
    }
  }

  /**
   * After each physics step: every active ragdoll shifts its bone history to the step's poses, and its actor follows
   * the root bone. Bones the backend reports unmoved are not read, and an unchanged root is not written, so a resting
   * ragdoll leaves the display interpolation as a resting body does.
   */
  afterStep(): void {
    const active = this.active;
    for (let index = 0; index < active.length; index++) {
      const state = active[index]!;
      const physics = state.physics;
      const bones = state.bones;
      if (!physics || !bones || !this.host.eligible(state.actor)) continue;
      const wasMoving = bones.moving;
      if (wasMoving) bones.prev.set(bones.curr);
      const moved = physics.readPoseInto(bones.curr);
      const snap = bones.snap;
      bones.snap = false;
      if (snap && moved) bones.prev.set(bones.curr);
      bones.moving = moved && !snap;
      if (wasMoving || moved || snap) bones.changed = true;
      this.writeRoot(state, bones, snap);
    }
  }

  /**
   * End of the physics phase, right after the bodies' `present` with the same `alpha`: each active ragdoll whose
   * history or `alpha` changed shows its bones at `lerp(prev, curr, alpha)` and sends them, once per frame. A resting
   * ragdoll (both step poses equal and already sent) does nothing.
   */
  present(alpha: number): void {
    const active = this.active;
    if (active.length === 0) return;
    const t = alpha > 0 ? (alpha < 1 ? alpha : 1) : 0;
    for (let index = 0; index < active.length; index++) {
      const bones = active[index]!.bones;
      if (!bones || !bones.changed && (!bones.moving || t === bones.shownAlpha)) continue;
      bones.changed = false;
      bones.shownAlpha = t;
      const { prev, curr, shown } = bones;
      let differs = false;
      if (!bones.moving || t === 1 || t === 0) {
        const source = !bones.moving || t === 1 ? curr : prev;
        for (let at = 0; at < shown.length; at++) if (!Object.is(shown[at], source[at])) { differs = true; break; }
        if (differs) shown.set(source);
      } else {
        for (let at = 0; at < shown.length; at += BONE) blendPhysicsPose(prev, at, curr, at, t, shown, at);
        differs = true;
      }
      if (differs) this.host.emit(bones.command);
    }
  }

  /**
   * Physics time was dropped (a pause change, a settled blocking load): each active ragdoll's bones collapse to their
   * latest step, which the next `present` shows, as `PhysicsInterpolation.settle` does for the root.
   */
  settle(): void {
    const active = this.active;
    for (let index = 0; index < active.length; index++) {
      const bones = active[index]!.bones;
      if (bones) this.collapse(bones);
    }
  }

  /** Set Actor Enable Collision: an active ragdoll's bones are the actor's collision. */
  setCollisionEnabled(actor: Actor, enabled: boolean): void {
    this.states.get(actor)?.physics?.setCollisionEnabled(enabled);
  }

  /** Whether bones pose this actor now, in the world: it cannot be carried elsewhere by its own pose. */
  isActive(actor: Actor): boolean {
    return this.active.length > 0 && this.states.get(actor)?.phase === "active";
  }

  /** An active ragdoll's actor stands where physics last put it: a script that wrote its transform moved nothing. */
  private onlyTurned(actor: Actor): boolean {
    const state = this.states.get(actor);
    if (state?.phase !== "active") return false;
    const { x, y, z } = actor.transform.position;
    return Object.is(x, state.at.x) && Object.is(y, state.at.y) && Object.is(z, state.at.z);
  }

  /**
   * A script wrote the actor's transform. A new place ends the ragdoll, which starts again there while it is enabled.
   * A turn leaves the limp body as it lies, as a character does whose script faces it to its input every tick: the
   * actor takes the facing, and stands up with it.
   */
  scriptMoved(actor: Actor): void {
    if (!this.onlyTurned(actor)) { this.retireActor(actor); return; }
    const world = composeActorWorldTransforms(this.findActor, [actor]).get(actor.guid);
    if (world) this.states.get(actor)!.rotation = { ...world.rotation };
  }

  /** A discontinuity on the actor: its bones show their latest step from now on, and the next step snaps the root. */
  private snapActor(actor: Actor): void {
    const bones = this.states.get(actor)?.bones;
    if (!bones) return;
    this.collapse(bones);
    bones.snap = true;
  }

  private collapse(bones: BoneHistory): void {
    if (!bones.moving) return;
    bones.prev.set(bones.curr);
    bones.moving = false;
    bones.changed = true;
  }

  /** The actor follows the root bone; written (and tracked for display) only when that changes its pose. */
  private writeRoot(state: RagdollState, bones: BoneHistory, snap: boolean): void {
    const actor = state.actor;
    const at = bones.rootIndex * BONE;
    const curr = bones.curr;
    const world = this.rootPosition;
    world.x = curr[at]! + state.offset.x;
    world.y = curr[at + 1]! + state.offset.y;
    world.z = curr[at + 2]! + state.offset.z;
    let position: Vec3 = world;
    let rotation: Transform["rotation"] = state.rotation;
    // Only a parented ragdoll composes (and allocates for) its parent chain.
    if (actorParentGuid(actor)) {
      ({ position, rotation } = actorLocalPhysicsTransform({ position: world, rotation }, actor,
        composeActorWorldTransforms(this.findActor, [actor])));
    }
    const shown = actor.transform;
    if (!snap && shown.position.x === position.x && shown.position.y === position.y && shown.position.z === position.z &&
      shown.rotation.x === rotation.x && shown.rotation.y === rotation.y && shown.rotation.z === rotation.z &&
      shown.rotation.w === rotation.w) return;
    // Physics' write, blended for display like a body's and snapped with the bones.
    this.host.interpolation?.track(actor, snap);
    actor.writeTransformPoseFromPhysics(position, rotation);
  }

  addImpulse(actor: Actor, impulse: Vec3, strength?: number): boolean {
    const state = this.states.get(actor);
    if (!state || state.phase === "failed") return false;
    if (state.physics) {
      state.physics.addImpulse(impulse, strength);
      return true;
    }
    const multiplier = strength ?? 1;
    if (![impulse.x, impulse.y, impulse.z, multiplier].every(Number.isFinite)) {
      throw new Error("Ragdoll impulses must be finite");
    }
    const pending = {
      x: state.pendingImpulse.x + impulse.x * multiplier,
      y: state.pendingImpulse.y + impulse.y * multiplier,
      z: state.pendingImpulse.z + impulse.z * multiplier,
    };
    if (![pending.x, pending.y, pending.z].every(Number.isFinite)) {
      throw new Error("Accumulated ragdoll impulse must remain finite");
    }
    // A single vector keeps the pending handoff bounded regardless of script calls.
    state.pendingImpulse = pending;
    return true;
  }

  /** Whether the actor's bones simulate now, so nothing else moves it. */
  drives(actor: Actor): boolean {
    return this.states.get(actor)?.phase === "active";
  }

  /** The ragdoll ends where it lies: an actor with Movement stands up there (`PhysicsWorldSync.standActor`). */
  private letGo(state: RagdollState): void {
    const body = rootBone(state.bones);
    this.retireActor(state.actor);
    if (body) this.host.physics().standActor(state.actor, this.host.world, body);
  }

  /** The ragdoll ends and leaves the actor's pose alone: a script placed the actor, or the actor goes. */
  retireActor(actor: Actor): void {
    const state = this.states.get(actor);
    if (!state) return;
    state.physics?.dispose();
    this.deactivate(state);
    this.host.physics().suppressActorBody(actor, false);
    this.states.delete(actor);
    state.component.setVariable("status", "disabled");
    this.host.emit({ type: "clearRagdollPose", slotId: state.slotId, requestId: state.requestId });
  }

  releaseSlot(_slotId: number, owner: Actor | undefined): void {
    if (owner) this.retireActor(owner);
  }

  dispose(): void {
    for (const actor of this.states.keys()) this.retireActor(actor);
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** The state no longer simulates bones: it leaves the per-step and per-frame passes. */
  private deactivate(state: RagdollState): void {
    state.bones = null;
    const index = this.active.indexOf(state);
    if (index >= 0) this.active.splice(index, 1);
  }

  private fail(state: RagdollState, error: unknown): void {
    const body = rootBone(state.bones);
    state.physics?.dispose();
    state.physics = null;
    this.deactivate(state);
    state.pendingImpulse = { x: 0, y: 0, z: 0 };
    state.phase = "failed";
    state.component.setVariable("status", "failed");
    this.host.physics().suppressActorBody(state.actor, false);
    if (body) this.host.physics().standActor(state.actor, this.host.world, body);
    this.host.emit({ type: "clearRagdollPose", slotId: state.slotId, requestId: state.requestId });
    this.host.error(new Error(`${componentLabel(state.component)}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }));
  }
}

/** The captured bones where the actor is now: it went on moving while the renderer drew and sent the pose. */
function movedBones(bones: RagdollBonePose[], from: Readonly<Vec3> | undefined, to: Readonly<Vec3>): RagdollBonePose[] {
  if (!from) return bones;
  const x = to.x - from.x, y = to.y - from.y, z = to.z - from.z;
  return bones.map((bone) => ({ ...bone, position: { x: bone.position.x + x, y: bone.position.y + y, z: bone.position.z + z } }));
}

function copyPosition(from: Readonly<Vec3>, to: Vec3): void {
  to.x = from.x; to.y = from.y; to.z = from.z;
}

/** The root bone's world position at the latest step; null while no bones simulate. */
function rootBone(bones: BoneHistory | null): Vec3 | null {
  if (!bones) return null;
  const at = bones.rootIndex * BONE;
  return { x: bones.curr[at]!, y: bones.curr[at + 1]!, z: bones.curr[at + 2]! };
}

/** The ragdoll owners a pass found, each with its first enabled ragdoll and how many it has, and what places them. */
type RagdollPass = { actors: Actor[]; components: ActorComponent[]; counts: number[]; scales: WorldTransformComposer };
const newPass = (): RagdollPass => ({ actors: [], components: [], counts: [], scales: new WorldTransformComposer() });

const SOURCE_VARIABLES = ["enabled", "totalMass", "radius", "angularLimit", "linearDamping", "angularDamping", "friction", "restitution", "layer", "mask", "overlapMask", "collisionPreset"] as const;

/** Writes all that a ragdoll's bones are made from over `descriptor`, for `sameDescriptor`: asked at every tick. */
function describeSource(actor: Actor, component: ActorComponent, scale: Vec3, descriptor: unknown[]): void {
  descriptor.length = 0;
  descriptor.push(scale.x, scale.y, scale.z);
  for (let index = 0; index < SOURCE_VARIABLES.length; index += 1) descriptor.push(component.getVariable(SOURCE_VARIABLES[index]!));
  const names = component.getVariable("boneNames");
  descriptor.push(names);
  if (Array.isArray(names)) for (let index = 0; index < names.length; index += 1) descriptor.push(names[index]);
  for (let index = 0; index < actor.components.length; index += 1) {
    const mesh = actor.components[index]!;
    if (mesh.classId === "RagdollComponent") {
      descriptor.push(mesh, mesh.destroyed, mesh.owner, mesh.getVariable("enabled"));
    }
    if (mesh.classId !== "MeshComponent" || mesh.destroyed || mesh.owner !== actor) continue;
    descriptor.push(mesh, mesh.assetGuid, mesh.getVariable("assetGuid"), mesh.getVariable("meshKind"));
    const { position, rotation, scale: localScale } = mesh.transform;
    descriptor.push(position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, localScale.x, localScale.y, localScale.z);
  }
}

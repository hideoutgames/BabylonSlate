import { parseRagdollProperties, type RagdollProperties, type Transform } from "@haptic/core";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import { RagdollPhysics, type Vec3 } from "@haptic/physics";
import { composeActorWorldTransforms } from "./actor-world-transform";
import { actorLocalPhysicsTransform, type PhysicsPoseTracker, type PhysicsWorldSync } from "./physics-sync";
import { sameDescriptor } from "./physics-preparation";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import { componentOwners } from "./world-component-index";

type CapturedPose = Extract<ControlMessage, { type: "ragdollPoseCaptured" }>;

interface RagdollHost {
  world: World;
  physics: () => PhysicsWorldSync;
  /** Display interpolation: told before each step writes a ragdoll's root pose to its actor. */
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
}

/** Renderer captures animation; only the worker creates and steps ragdoll bodies. */
export class RagdollWorldSync implements RuntimeSubsystem {
  private readonly states = new Map<Actor, RagdollState>();
  private sequence = 0;
  private readonly host: RagdollHost;

  constructor(host: RagdollHost) {
    this.host = host;
  }

  /** The live actor by guid, as the World's own registry answers it; no per-call index over every actor. */
  private readonly findActor = (guid: string): Actor | undefined => this.host.world.findActor(guid);

  sync(): void {
    const owners = componentOwners(this.host.world, "RagdollComponent");
    // A world without ragdolls allocates nothing per tick.
    if (owners.length === 0 && this.states.size === 0) return;
    const candidates = new Map<Actor, { component: ActorComponent; count: number }>();
    for (const actor of owners) {
      if (actor.destroyed || !this.host.eligible(actor)) continue;
      let component: ActorComponent | undefined;
      let count = 0;
      for (const entry of actor.components) {
        if (entry.classId !== "RagdollComponent" || entry.destroyed || entry.owner !== actor || entry.getVariable("enabled") !== true) continue;
        component ??= entry;
        count++;
      }
      if (component) candidates.set(actor, { component, count });
    }
    for (const actor of this.states.keys()) if (!candidates.has(actor)) this.retireActor(actor);
    // Only ragdoll owners are scanned, with enabled state read live, and unrelated actor
    // transforms stay untouched. Disabled ragdolls need no hierarchy preparation.
    if (!candidates.size) return;
    const transforms = composeActorWorldTransforms(this.findActor, candidates.keys());
    for (const [actor, { component, count }] of candidates) {
      const old = this.states.get(actor);
      const slotId = this.host.slot(actor);
      if (slotId === undefined) continue;
      const scale = transforms.get(actor.guid)?.scale ?? actor.transform.scale;
      const descriptor = sourceDescriptor(actor, component, scale);
      if (old?.component === component && old.slotId === slotId && sameDescriptor(old.descriptor, descriptor)) {
        // Scripts may have been replaced since the bones were created.
        if (old.physics) this.host.physics().refreshContactReporting(actor);
        // A pending request waits for the renderer without a tick deadline: simulation keeps
        // ticking while the renderer still loads the Model or holds frames that do not animate,
        // and the renderer reports every capture failure itself.
        continue;
      }
      this.retireActor(actor);
      const state: RagdollState = {
        actor, component, descriptor, slotId,
        requestId: `ragdoll:${++this.sequence}:${actor.guid}:${component.guid}`,
        properties: null, phase: "pending", physics: null,
        pendingImpulse: { x: 0, y: 0, z: 0 },
        offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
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
      physics = new RagdollPhysics(sync.getBackend(), state.actor.guid, state.requestId, message.bones,
        { ...state.properties, ...sync.collisionFilter(state.properties, state.component.getVariable("collisionPreset")) },
        initialVelocity,
        sync.claimContactReporting(state.actor));
      physics.addImpulse(state.pendingImpulse);
      state.pendingImpulse = { x: 0, y: 0, z: 0 };
      const bones = physics.readPose();
      const root = bones.find((bone) => bone.name === physics!.rootBoneName);
      if (!root) throw new Error("The ragdoll has no root bone pose");
      const transform = composeActorWorldTransforms(this.findActor, [state.actor]).get(state.actor.guid)!;
      state.offset = { x: transform.position.x - root.position.x, y: transform.position.y - root.position.y, z: transform.position.z - root.position.z };
      state.rotation = { ...transform.rotation };
      this.host.physics().suppressActorBody(state.actor, true);
      state.physics = physics;
      state.phase = "active";
      state.component.setVariable("status", "active");
      this.host.emit({ type: "setRagdollPose", slotId: state.slotId, requestId: state.requestId, bones });
    } catch (error) {
      physics?.dispose();
      this.fail(state, error);
    }
  }

  afterStep(): void {
    if (this.states.size === 0) return;
    const active = [...this.states.values()].filter((state) => state.physics && this.host.eligible(state.actor));
    if (!active.length) return;
    const transforms = composeActorWorldTransforms(this.findActor, active.map((state) => state.actor));
    for (const state of active) {
      if (!state.physics) continue;
      const bones = state.physics.readPose();
      const root = bones.find((bone) => bone.name === state.physics!.rootBoneName);
      if (!root) continue;
      const position = { x: root.position.x + state.offset.x, y: root.position.y + state.offset.y, z: root.position.z + state.offset.z };
      const local = actorLocalPhysicsTransform({ position, rotation: state.rotation }, state.actor, transforms);
      // The simulated root's pose is physics' write, blended for display like a body's.
      this.host.interpolation?.track(state.actor);
      state.actor.writeTransformPoseFromPhysics(local.position, local.rotation);
      transforms.set(state.actor.guid, { position, rotation: state.rotation, scale: transforms.get(state.actor.guid)!.scale });
      this.host.emit({ type: "setRagdollPose", slotId: state.slotId, requestId: state.requestId, bones });
    }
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

  retireActor(actor: Actor): void {
    const state = this.states.get(actor);
    if (!state) return;
    state.physics?.dispose();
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
  }

  private fail(state: RagdollState, error: unknown): void {
    state.physics?.dispose();
    state.physics = null;
    state.pendingImpulse = { x: 0, y: 0, z: 0 };
    state.phase = "failed";
    state.component.setVariable("status", "failed");
    this.host.physics().suppressActorBody(state.actor, false);
    this.host.emit({ type: "clearRagdollPose", slotId: state.slotId, requestId: state.requestId });
    this.host.error(new Error(`Ragdoll ${state.component.guid} on actor ${state.actor.guid}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }));
  }
}

function sourceDescriptor(actor: Actor, component: ActorComponent, scale: Vec3): unknown[] {
  const descriptor: unknown[] = [scale.x, scale.y, scale.z];
  for (const name of ["enabled", "totalMass", "radius", "angularLimit", "linearDamping", "angularDamping", "friction", "restitution", "layer", "mask", "overlapMask", "collisionPreset"]) {
    descriptor.push(component.getVariable(name));
  }
  const names = component.getVariable("boneNames");
  descriptor.push(names);
  if (Array.isArray(names)) descriptor.push(...names);
  for (const mesh of actor.components) {
    if (mesh.classId === "RagdollComponent") {
      descriptor.push(mesh, mesh.destroyed, mesh.owner, mesh.getVariable("enabled"));
    }
    if (mesh.classId !== "MeshComponent" || mesh.destroyed || mesh.owner !== actor) continue;
    descriptor.push(mesh, mesh.assetGuid, mesh.getVariable("assetGuid"), mesh.getVariable("meshKind"));
    const { position, rotation, scale: localScale } = mesh.transform;
    descriptor.push(position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, localScale.x, localScale.y, localScale.z);
  }
  return descriptor;
}

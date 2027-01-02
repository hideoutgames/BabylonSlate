import type { CommandMessage, VoiceOffset } from "@haptic/bridge";
import { inverseQuat, multiplyQuatsRaw, parseAttachLocationType, rotateVectorRawInto, type Transform } from "@haptic/core";
import { ActorComponent, type Actor, type World } from "@haptic/object-model";
import { actorChainWorldTransform } from "./actor-world-transform";
import { componentWorldTransform } from "./tween-transforms";

/** What Play Sound Attached attaches its voice to, as the script context passes it. */
export interface SoundAttachment {
  target: Actor | ActorComponent;
  /** A bone or socket of the target's actor to follow; empty for the target itself. */
  bone: string;
  location: { x: number; y: number; z: number };
  rotation: Transform["rotation"];
  locationType: unknown;
  stopWithTarget: boolean;
}

/** What `playSound` says of where the voice is on its emitter. */
type SoundPlace = Pick<Extract<CommandMessage, { type: "playSound" }>, "emitterOffset" | "emitterPlace" | "emitterBone" | "emitterWorld">;
type Vec3 = Transform["position"];
type Attached = {
  target: Actor | ActorComponent;
  actor: Actor;
  /** The sound's place in the target's own space, scaled with it, and its turn there. */
  local: Vec3;
  turn: Transform["rotation"];
  /** On a bone, which the host follows: nothing here moves it. */
  onBone: boolean;
  stopWithTarget: boolean;
  sent: VoiceOffset | null;
};

interface AttachedSoundsHost {
  isLive(voiceId: string): boolean;
  findActor(guid: string): Actor | undefined;
  emit(command: CommandMessage): void;
}

/** Below this a difference is rounding: the actor moved, not what the sound is attached to. */
const OFFSET_EPSILON = 1e-6;

/**
 * Where each Play Sound Attached voice is on its actor. The audio host places a voice by its actor's drawn pose (bones
 * included), so the worker sends only the rigid offset from that actor, again when it changes; on a bone, which only the
 * host knows the place of, it names the bone once. A target destroyed while
 * its actor lives frees the voice where it is, or stops it; a destroyed actor's `despawn` says where it leaves the voice (`placeLeft`).
 */
export class RuntimeAttachedSounds {
  private readonly host: AttachedSoundsHost;
  private readonly attached = new Map<string, Attached>();
  private readonly left = new WeakMap<Actor, VoiceOffset>();

  constructor(host: AttachedSoundsHost) {
    this.host = host;
  }

  observe(world: World): void {
    world.addChangeObserver({ onActorDestroyed: (actor) => this.noteLeft(actor) });
  }

  /** Attaches a voice about to play; where its play command says it is, nothing when it plays at the actor itself. */
  attach(voiceId: string, attachment: SoundAttachment): SoundPlace {
    const { target, stopWithTarget } = attachment;
    const actor = target instanceof ActorComponent ? target.owner : target;
    if (!actor) return {};
    const entry: Attached = { target, actor, local: { x: 0, y: 0, z: 0 }, turn: { x: 0, y: 0, z: 0, w: 1 }, onBone: false, stopWithTarget, sent: null };
    const type = parseAttachLocationType(attachment.locationType);
    this.attached.set(voiceId, entry);
    // An actor in a Scene Layer is heard from its own place.
    if (actor.sceneLayerId) return {};
    const { location, rotation } = attachment;
    const pose = actorChainWorldTransform(actor, (guid) => this.host.findActor(guid));
    const place = pose ? { emitterPlace: voicePlace(pose.position, pose.rotation) } : {};
    if (attachment.bone) {
      entry.onBone = true;
      const scale = pose?.scale ?? { x: 1, y: 1, z: 1 };
      const offset = voicePlace({ x: location.x * scale.x, y: location.y * scale.y, z: location.z * scale.z }, rotation);
      return {
        ...place, emitterBone: attachment.bone,
        ...(type === "Keep World Position" ? { emitterWorld: voicePlace(location, rotation) } : {}),
        ...(type === "Keep Relative Offset" && !sameOffset(offset, null) ? { emitterOffset: offset } : {}),
      };
    }
    if (type === "Keep Relative Offset") {
      entry.local = { ...location };
      entry.turn = rotation;
    } else if (type === "Keep World Position") {
      const frame = this.targetPose(entry);
      if (frame) {
        entry.local = toLocal(frame, location);
        entry.turn = multiplyQuatsRaw(inverseQuat(frame.rotation), rotation);
      }
    }
    entry.sent = this.offset(entry);
    return { ...place, ...(entry.sent ? { emitterOffset: entry.sent } : {}) };
  }

  /** Where `actor`, which goes or has gone, leaves the sounds attached to it that go on; undefined without one. */
  placeLeft(actor: Actor): VoiceOffset | undefined {
    const left = this.left.get(actor);
    if (left || actor.sceneLayerId) return left;
    for (const entry of this.attached.values()) {
      if (entry.actor !== actor || entry.stopWithTarget) continue;
      const pose = actorChainWorldTransform(actor, (guid) => this.host.findActor(guid));
      return pose ? voicePlace(pose.position, pose.rotation) : undefined;
    }
    return undefined;
  }

  /** Before the actor is taken apart, which its `despawn` may follow only as the tick is published. */
  private noteLeft(actor: Actor): void {
    const place = this.attached.size > 0 ? this.placeLeft(actor) : undefined;
    if (place) this.left.set(actor, place);
  }

  /** After a tick's scripts: sends the offsets that changed, and lets go of what was destroyed. */
  sync(): void {
    for (const [voiceId, entry] of this.attached) {
      if (!this.host.isLive(voiceId)) {
        this.attached.delete(voiceId);
        continue;
      }
      if (entry.target.destroyed || entry.actor.destroyed) {
        this.attached.delete(voiceId);
        if (entry.stopWithTarget) this.host.emit({ type: "stopSound", voiceId });
        else if (!entry.actor.destroyed) this.host.emit({ type: "setVoiceOffset", voiceId, offset: null });
        continue;
      }
      if (entry.onBone) continue;
      const offset = this.offset(entry);
      if (sameOffset(offset, entry.sent)) continue;
      entry.sent = offset;
      this.host.emit({ type: "setVoiceOffset", voiceId, offset: offset ?? { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 } });
    }
  }

  private targetPose(entry: Attached): Transform | null {
    const findActor = (guid: string) => this.host.findActor(guid);
    // A component with no place of its own, such as a script's, is at its actor.
    return (entry.target instanceof ActorComponent ? componentWorldTransform(entry.target, findActor) : null)
      ?? actorChainWorldTransform(entry.actor, findActor);
  }

  private offset(entry: Attached): VoiceOffset | null {
    if (entry.actor.sceneLayerId) return null;
    const actor = actorChainWorldTransform(entry.actor, (guid) => this.host.findActor(guid));
    const target = this.targetPose(entry);
    if (!actor || !target) return entry.sent;
    const { local } = entry;
    const at = rotateVectorRawInto(target.rotation, local.x * target.scale.x, local.y * target.scale.y, local.z * target.scale.z, { x: 0, y: 0, z: 0 });
    const inverse = inverseQuat(actor.rotation);
    rotateVectorRawInto(inverse, at.x + target.position.x - actor.position.x, at.y + target.position.y - actor.position.y,
      at.z + target.position.z - actor.position.z, at);
    const turn = multiplyQuatsRaw(multiplyQuatsRaw(inverse, target.rotation), entry.turn);
    const offset = { x: at.x, y: at.y, z: at.z, qx: turn.x, qy: turn.y, qz: turn.z, qw: turn.w };
    return sameOffset(offset, null) ? null : offset;
  }
}

function voicePlace(position: Vec3, rotation: Transform["rotation"]): VoiceOffset {
  return { x: position.x, y: position.y, z: position.z, qx: rotation.x, qy: rotation.y, qz: rotation.z, qw: rotation.w };
}

function toLocal(frame: Transform, world: Vec3): Vec3 {
  const at = rotateVectorRawInto(inverseQuat(frame.rotation), world.x - frame.position.x, world.y - frame.position.y, world.z - frame.position.z, { x: 0, y: 0, z: 0 });
  // A scale of 0 has no inverse: the sound stays at the target on that axis.
  const over = (value: number, scale: number) => (scale === 0 ? 0 : value / scale);
  return { x: over(at.x, frame.scale.x), y: over(at.y, frame.scale.y), z: over(at.z, frame.scale.z) };
}

/** Whether two offsets are the same place and turn; null is the actor itself. */
function sameOffset(a: VoiceOffset | null, b: VoiceOffset | null): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= OFFSET_EPSILON;
  return near(a?.x ?? 0, b?.x ?? 0) && near(a?.y ?? 0, b?.y ?? 0) && near(a?.z ?? 0, b?.z ?? 0)
    && near(a?.qx ?? 0, b?.qx ?? 0) && near(a?.qy ?? 0, b?.qy ?? 0) && near(a?.qz ?? 0, b?.qz ?? 0) && near(a?.qw ?? 1, b?.qw ?? 1);
}

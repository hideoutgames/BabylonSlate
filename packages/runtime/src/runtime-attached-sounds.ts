import type { CommandMessage, VoiceOffset } from "@haptic/bridge";
import { inverseQuat, multiplyQuatsRaw, parseAttachLocationType, rotateVectorRawInto, type Transform } from "@haptic/core";
import { ActorComponent, type Actor } from "@haptic/object-model";
import { actorChainWorldTransform } from "./actor-world-transform";
import { componentWorldTransform } from "./tween-transforms";

/** What Play Sound Attached attaches its voice to, as the script context passes it. */
export interface SoundAttachment {
  target: Actor | ActorComponent;
  location: { x: number; y: number; z: number };
  locationType: unknown;
  stopWithTarget: boolean;
}

type Vec3 = Transform["position"];
type Attached = {
  target: Actor | ActorComponent;
  actor: Actor;
  /** The sound's place in the target's own space, scaled with it. */
  local: Vec3;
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
 * included), so the worker sends only the rigid offset from that actor, again when it changes. A target destroyed while
 * its actor lives frees the voice where it is, or stops it; the host already leaves a voice where a destroyed actor was.
 */
export class RuntimeAttachedSounds {
  private readonly host: AttachedSoundsHost;
  private readonly attached = new Map<string, Attached>();

  constructor(host: AttachedSoundsHost) {
    this.host = host;
  }

  /** Attaches a voice about to play; its first offset, null when it plays at the actor itself. */
  attach(voiceId: string, attachment: SoundAttachment): VoiceOffset | null {
    const { target, stopWithTarget } = attachment;
    const actor = target instanceof ActorComponent ? target.owner : target;
    if (!actor) return null;
    const entry: Attached = { target, actor, local: { x: 0, y: 0, z: 0 }, stopWithTarget, sent: null };
    const type = parseAttachLocationType(attachment.locationType);
    if (type === "Keep Relative Offset") entry.local = { ...attachment.location };
    else if (type === "Keep World Position") {
      const frame = this.targetPose(entry);
      if (frame) entry.local = toLocal(frame, attachment.location);
    }
    this.attached.set(voiceId, entry);
    entry.sent = this.offset(entry);
    return entry.sent;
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
    // An actor in a Scene Layer is heard from its own place.
    if (entry.actor.sceneLayerId) return null;
    const actor = actorChainWorldTransform(entry.actor, (guid) => this.host.findActor(guid));
    const target = this.targetPose(entry);
    if (!actor || !target) return entry.sent;
    const { local } = entry;
    const at = rotateVectorRawInto(target.rotation, local.x * target.scale.x, local.y * target.scale.y, local.z * target.scale.z, { x: 0, y: 0, z: 0 });
    const inverse = inverseQuat(actor.rotation);
    rotateVectorRawInto(inverse, at.x + target.position.x - actor.position.x, at.y + target.position.y - actor.position.y,
      at.z + target.position.z - actor.position.z, at);
    const turn = multiplyQuatsRaw(inverse, target.rotation);
    const offset = { x: at.x, y: at.y, z: at.z, qx: turn.x, qy: turn.y, qz: turn.z, qw: turn.w };
    return sameOffset(offset, null) ? null : offset;
  }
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

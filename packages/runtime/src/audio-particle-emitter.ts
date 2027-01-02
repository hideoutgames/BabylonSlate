import type { CommandMessage } from "@haptic/bridge";
import { parseParticleRetrigger } from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { particleSystemGuidOf } from "./component-assets";
import type { OwnerAdmission } from "./owner-admission";
import { particleComponentOverrides } from "./particle-parameter-bindings";
import type { RuntimeAttachedSounds } from "./runtime-attached-sounds";
import { componentVoiceId, type RuntimeVoices } from "./runtime-voices";
import type { ScriptHostServices } from "./script-host";

interface AudioParticleEmitterHost {
  slot(actor: Actor): number | undefined;
  frameId(): number;
  emit(command: CommandMessage): void;
  /** Whether the component's effect plays now. */
  isParticlePlaying(actor: Actor, component: ActorComponent): boolean;
  /** A spawned effect that was stopped while its System loaded: the System arrives without playing. */
  arrivesStopped(actor: Actor): boolean;
}

/**
 * Sends Audio and Particle component playback commands: Play on Start voices
 * and particle systems when an actor is realized or a component refreshes,
 * and the stops the driver sends before an actor's `despawn`. It holds no
 * state; the driver decides when each runs.
 */
export class AudioParticleEmitter {
  /** Authored playback starts once the actor's owner can run, else waits in its owner queue. */
  private readonly admission: Pick<OwnerAdmission, "canRun" | "runBeforeCreation">;
  private readonly host: AudioParticleEmitterHost;

  constructor(admission: Pick<OwnerAdmission, "canRun" | "runBeforeCreation">, host: AudioParticleEmitterHost) {
    this.admission = admission;
    this.host = host;
  }

  emitAudio(actor: Actor): void {
    if (!this.admission.canRun(actor)) {
      this.admission.runBeforeCreation(actor, () => this.emitAudio(actor));
      return;
    }
    for (const component of actor.components) {
      if (component.destroyed || component.classId !== "AudioComponent") continue;
      const playOnStart = component.getVariable("playOnStart") !== false;
      const assetGuid = component.getVariable("audioAssetGuid");
      if (!playOnStart || typeof assetGuid !== "string" || !assetGuid) continue;
      const volume = Number(component.getVariable("volume") ?? 1);
      this.host.emit({
        type: "playSound",
        assetGuid,
        volume: Number.isFinite(volume) ? volume : 1,
        frameId: this.host.frameId(),
        loop: component.getVariable("loop") === true,
        voiceId: componentVoiceId(component),
        emitterActorGuid: actor.guid,
      });
    }
  }

  /** A refreshed Audio component applies its volume to the playing voice. */
  emitVoiceGain(component: ActorComponent): void {
    const volume = Number(component.getVariable("volume") ?? 1);
    this.host.emit({
      type: "setVoiceGain",
      voiceId: componentVoiceId(component),
      volume: Number.isFinite(volume) ? volume : 1,
    });
  }

  stopAudio(actor: Actor): void {
    for (const component of actor.components) {
      if (component.classId !== "AudioComponent") continue;
      this.host.emit({ type: "stopSound", voiceId: componentVoiceId(component) });
    }
  }

  /**
   * Assigns the actor's effects, or only that of `written`, a component whose `property` a write changed. An assignment
   * starts an effect anew: a new System plays at once, any other property leaves an effect that does not play stopped.
   * Without a System `written` loses its effect.
   */
  emitParticles(actor: Actor, written?: ActorComponent, property?: string): void {
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return;
    const canRun = this.admission.canRun(actor);
    for (const component of actor.components) {
      if (component.destroyed || component.classId !== "ParticleComponent" || (written && component !== written)) {
        continue;
      }
      const assetGuid = particleSystemGuidOf(component);
      if (!assetGuid) {
        if (written) this.host.emit({ type: "assignParticle", slotId, actorGuid: actor.guid, componentId: component.guid, particleSystemGuid: null });
        continue;
      }
      const plays = !written ? component.getVariable("playOnStart") !== false
        : property === "particleSystemGuid" ? !this.host.arrivesStopped(actor) : this.host.isParticlePlaying(actor, component);
      const sortingLayer = component.getVariable("sortingLayer");
      const orderInLayer = component.getVariable("orderInLayer");
      const retrigger = parseParticleRetrigger(component.getVariable("retrigger"));
      this.host.emit({
        type: "assignParticle",
        slotId,
        actorGuid: actor.guid,
        componentId: component.guid,
        particleSystemGuid: assetGuid,
        play: canRun && plays,
        sortingLayer:
          typeof sortingLayer === "string" && sortingLayer.trim() !== ""
            ? sortingLayer
            : "Default",
        orderInLayer:
          typeof orderInLayer === "number" && Number.isFinite(orderInLayer)
            ? Math.round(orderInLayer)
            : 0,
        ...(retrigger === "restart" ? { retrigger } : {}),
        ...(component.getVariable("visible") === false ? { hidden: true } : {}),
        ...particleOverridesField(component),
      });
      if (plays && !canRun) {
        this.admission.runBeforeCreation(actor, () => this.host.emit({ type: "setParticlePlaying", actorGuid: actor.guid,
          componentId: component.guid, playing: true }));
      }
    }
  }

  /** Set Visibility: hides or shows a component's effect without starting it again. */
  emitParticleHidden(actor: Actor, component: ActorComponent): void {
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return;
    this.host.emit({ type: "setParticleHidden", slotId, actorGuid: actor.guid, componentId: component.guid,
      hidden: component.getVariable("visible") === false });
  }

  /** Clears the actor's particle systems; one without a render slot never had any assigned. */
  stopParticles(actor: Actor): void {
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return;
    for (const component of actor.components) {
      if (component.classId !== "ParticleComponent") continue;
      this.host.emit({
        type: "assignParticle",
        slotId,
        actorGuid: actor.guid,
        componentId: component.guid,
        particleSystemGuid: null,
      });
    }
  }
}

interface AudioHostDeps {
  frameId(): number;
  /** Names a script voice that has no id, so it can be traced, stopped and resumed. */
  scriptVoiceId(): string;
  emit(command: CommandMessage): void;
  /** The session's live voices and their fades (`RuntimeVoices`). */
  voices: Pick<RuntimeVoices, "isLive" | "fade" | "volumeOf" | "pitchOf" | "isPaused" | "setPaused" | "masterVolume" | "channelVolume">;
  attachedSounds: Pick<RuntimeAttachedSounds, "attach">;
  /** Whether the game pause holds the voice (`GamePauseVoices.holds`): Resume Sound leaves such a voice held. */
  heldByGamePause(voiceId: string): boolean;
}

/** Script audio and particle calls: sounds, particle playback and mixer volumes. */
export function createAudioHostBindings(deps: AudioHostDeps): Pick<ScriptHostServices,
  "playSound" | "stopSound" | "scriptVoiceId" | "soundVoices" | "setParticlePlaying" | "emitParticleBurst" |
  "setChannelVolume" | "setGlobalVolume" | "channelVolume" | "globalVolume"> {
  return {
    playSound: (asset, volume, options) => {
      const level = Number(volume ?? 1);
      const voiceId = options?.voiceId ?? deps.scriptVoiceId();
      const place = options?.attach ? deps.attachedSounds.attach(voiceId, options.attach) : {};
      deps.emit({
        type: "playSound",
        assetGuid: String(asset ?? ""),
        volume: Number.isFinite(level) ? level : 1,
        frameId: deps.frameId(),
        emitterActorGuid: options?.emitterActorGuid ?? null,
        loop: options?.loop,
        voiceId,
        ...place,
        ...(options?.unplaced ? { unplaced: true } : {}),
        ...(options?.nonSpatial ? { nonSpatial: true } : {}),
        ...(options?.location ? { location: options.location } : {}),
        ...(options?.pitch !== undefined && options.pitch !== 1 ? { pitch: options.pitch } : {}),
      });
    },
    stopSound: (voiceId) => {
      deps.emit({ type: "stopSound", voiceId });
    },
    scriptVoiceId: () => deps.scriptVoiceId(),
    soundVoices: {
      isPlaying: (voiceId) => deps.voices.isLive(voiceId),
      volume: (voiceId) => deps.voices.volumeOf(voiceId),
      // Only voices this session started and has not stopped: a stale handle sends nothing.
      setVolume: (voiceId, volume) => {
        if (deps.voices.isLive(voiceId)) for (const command of deps.voices.fade(voiceId, 0, volume)) deps.emit(command);
      },
      setPitch: (voiceId, pitch) => {
        if (deps.voices.isLive(voiceId)) deps.emit({ type: "setVoicePitch", voiceId, pitch });
      },
      pitch: (voiceId) => deps.voices.pitchOf(voiceId),
      isPaused: (voiceId) => deps.voices.isPaused(voiceId),
      // The host holds a voice while Pause Sound or the game pause does: each releases only its own hold.
      setPaused: (voiceId, paused) => {
        if (deps.voices.setPaused(voiceId, paused) && !deps.heldByGamePause(voiceId)) deps.emit({ type: "setVoicePaused", voiceId, paused });
      },
      fade: (voiceId, seconds, to, options) => {
        for (const command of deps.voices.fade(voiceId, seconds, to, options)) deps.emit(command);
      },
    },
    setParticlePlaying: (actorGuid, playing, componentId, restart) => {
      deps.emit({
        type: "setParticlePlaying",
        actorGuid: String(actorGuid ?? ""),
        playing: Boolean(playing),
        ...(componentId ? { componentId: String(componentId) } : {}),
        ...(restart && playing ? { restart: true } : {}),
      });
    },
    emitParticleBurst: (actorGuid, count, slot, componentId) => {
      const particles = Math.floor(Number(count));
      if (!(particles > 0)) return;
      const index = Math.floor(Number(slot));
      deps.emit({
        type: "emitParticleBurst",
        actorGuid: String(actorGuid ?? ""),
        count: particles,
        ...(Number.isFinite(index) && index >= 0 ? { slot: index } : {}),
        ...(componentId ? { componentId: String(componentId) } : {}),
      });
    },
    setChannelVolume: (channelGuid, volume) => {
      deps.emit({
        type: "setChannelVolume",
        channelGuid: String(channelGuid ?? ""),
        volume: Number(volume ?? 1),
      });
    },
    setGlobalVolume: (volume) => {
      deps.emit({
        type: "setGlobalVolume",
        volume: Number(volume ?? 1),
      });
    },
    channelVolume: (channelGuid) => deps.voices.channelVolume(String(channelGuid ?? "")),
    globalVolume: () => deps.voices.masterVolume(),
  };
}

/** `assignParticle.parameters` from the component's Parameter Overrides, omitted when it has none. */
function particleOverridesField(component: ActorComponent): { parameters?: Record<string, number[]> } {
  const overrides = particleComponentOverrides(component);
  return Object.keys(overrides).length ? { parameters: overrides } : {};
}

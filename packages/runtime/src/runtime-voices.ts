import { clampAudioGain, clampPitchMultiplier, type AudioMixerPayload } from "@haptic/assets";
import type { CommandMessage } from "@haptic/bridge";
import { createSeededRng, type Rng } from "@haptic/core";
import type { TraceAudioState, TraceVoice } from "@haptic/debugger";
import type { ActorComponent, EngineObject } from "@haptic/object-model";

type LiveVoice = Omit<TraceVoice, "elapsedSeconds"> & { startedAt: number };
/** A volume ramp (Fade In / Fade Out Sound): `from` to `to` over `seconds`, then a stop when `stopAtEnd`. */
type VoiceFade = { from: number; to: number; seconds: number; elapsed: number; stopAtEnd: boolean; begun: boolean };
type PlaySound = Extract<CommandMessage, { type: "playSound" }>;

/** Separates the voice draws from the World and script streams that share the session seed. */
const VOICE_STREAM_SALT = 0x564f4943;

/**
 * The voices this session's commands started and have not stopped, so trace
 * frames can record them. It watches the outgoing `playSound` / `stopSound` /
 * `setVoiceGain` commands and the host's `audioVoiceEnded` reports. Voice age
 * is the frames' real length (excluding pauses): audio plays in real time, while
 * `slomo` and the frame clamp only slow the simulation.
 *
 * It also draws each new voice's clip and pitch choice (`prepare`) from a
 * seeded stream of its own, so a run with the same seed plays the same clips
 * and pitches and traces record the choice.
 */
/**
 * The voice an Audio component plays as. Every copy of a Scene Layer holds components of the same guid, so a voice there
 * names its actor too.
 */
export function componentVoiceId(component: ActorComponent): string {
  const owner = component.owner;
  return owner?.sceneLayerId ? `${owner.guid}:${component.guid}` : component.guid;
}

export class RuntimeVoices {
  private readonly live = new Map<string, LiveVoice>();
  private readonly fades = new Map<string, VoiceFade>();
  private readonly seed: () => number;
  private rng: Rng | null = null;
  private clockSeconds = 0;
  private nextScriptVoice = 1;
  /** The load of the active Scene (`activeScene`'s `sceneLoadId`), once one is active. */
  private activeSceneLoadId: number | undefined;
  /** The last `setGlobalVolume` (Set Global Volume or the console's `volume`), null while the Audio Mixer's applies. */
  private sessionGlobalVolume: number | null = null;
  /** Set Channel Volume's volumes this session, by Audio Channel guid, for channels the Audio Mixer lists. */
  private readonly sessionChannelVolumes = new Map<string, number>();
  /** The project's Audio Mixer the host plays through, null when none is selected. */
  private mixer: AudioMixerPayload | null = null;
  /** Each live voice's play-call pitch multiplier, when it is not 1. */
  private readonly pitches = new Map<string, number>();
  /** Voices Pause Sound holds, until Resume Sound. */
  private readonly paused = new Set<string>();

  /** Voices of objects made with Create Object that were alive as the Scene changed (`leaveScene`). */
  private readonly objectVoices = new Map<string, EngineObject>();

  /** `seed` is read at the first draw: the session seed. */
  constructor(seed: () => number) {
    this.seed = seed;
  }

  /**
   * A tick starts: voices started from now on are that many seconds younger. Returns the commands that move each
   * fading voice's volume on by `dtSeconds`, and stop a voice whose fade out has finished. `held`: voices the game
   * pause holds.
   */
  advance(dtSeconds: number, firstDtSeconds: number = dtSeconds, held: (voiceId: string) => boolean = () => false): CommandMessage[] {
    this.clockSeconds += dtSeconds;
    if (!this.fades.size) return [];
    const commands: CommandMessage[] = [];
    for (const [voiceId, fade] of [...this.fades]) {
      // The fade of a sound that Pause Sound or the game pause holds waits with it.
      if (this.paused.has(voiceId) || held(voiceId)) continue;
      fade.elapsed += fade.begun ? dtSeconds : firstDtSeconds;
      fade.begun = true;
      commands.push(...this.fadeCommands(voiceId, fade));
    }
    return commands;
  }

  /**
   * Ramp a live voice's play-call volume to `to` over `seconds` of real time, from `from` (its current volume when
   * omitted), replacing any fade it had. Returns the commands for the ramp's start: the whole change, and the stop,
   * when `seconds` is not above 0.
   */
  fade(voiceId: string, seconds: number, to: number, options: { from?: number; stopAtEnd?: boolean } = {}): CommandMessage[] {
    const voice = this.live.get(voiceId);
    if (!voice) return [];
    const fade: VoiceFade = {
      from: options.from ?? voice.volume,
      to,
      seconds: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
      elapsed: 0,
      stopAtEnd: options.stopAtEnd === true,
      begun: false,
    };
    this.fades.set(voiceId, fade);
    return this.fadeCommands(voiceId, fade);
  }

  private fadeCommands(voiceId: string, fade: VoiceFade): CommandMessage[] {
    const done = fade.elapsed >= fade.seconds;
    const volume = done ? fade.to : fade.from + (fade.to - fade.from) * (fade.elapsed / fade.seconds);
    const commands: CommandMessage[] = [{ type: "setVoiceGain", voiceId, volume }];
    if (done) {
      this.fades.delete(voiceId);
      if (fade.stopAtEnd) commands.push({ type: "stopSound", voiceId });
    }
    return commands;
  }

  /** Whether this session started the voice and it has not stopped or ended. */
  isLive(voiceId: string): boolean {
    return this.live.has(voiceId);
  }

  /** The play-call volume a live voice has now, mid-fade included; 0 for a voice that is not live. */
  volumeOf(voiceId: string): number {
    return this.live.get(voiceId)?.volume ?? 0;
  }

  /** The session's master volume over the Audio Mixer's, as the host applies it; null while the Audio Mixer's own applies. */
  globalVolume(): number | null {
    return this.sessionGlobalVolume;
  }

  /** The Audio Mixer the host plays through (Project Settings), whose volumes apply until a script sets its own. */
  setMixer(mixer: AudioMixerPayload | null): void {
    this.mixer = mixer;
  }

  /** The master volume sounds play at: the session's (Set Global Volume), else the Audio Mixer's; 1 with no mixer. */
  masterVolume(): number {
    if (!this.mixer) return 1;
    return this.sessionGlobalVolume ?? clampAudioGain(this.mixer.globalVolume);
  }

  /**
   * An Audio Channel's volume as the host applies it: the session's (Set Channel Volume), else the Audio Mixer's; 1 for
   * a channel the mixer does not list, or with no mixer, since nothing scales it then.
   */
  channelVolume(channelGuid: string): number {
    const entry = this.mixer?.channels.find((channel) => channel.channelGuid === channelGuid);
    if (!entry) return 1;
    return this.sessionChannelVolumes.get(channelGuid) ?? clampAudioGain(entry.volume);
  }

  /** A live voice's play-call pitch multiplier, as the host plays it; 0 for a voice that is not live. */
  pitchOf(voiceId: string): number {
    return this.live.has(voiceId) ? this.pitches.get(voiceId) ?? 1 : 0;
  }

  /** Whether Pause Sound holds the live voice. */
  isPaused(voiceId: string): boolean {
    return this.paused.has(voiceId);
  }

  /** Pause Sound / Resume Sound: holds or releases a live voice. False when nothing changes (not live, or already so). */
  setPaused(voiceId: string, paused: boolean): boolean {
    if (!this.live.has(voiceId) || this.paused.has(voiceId) === paused) return false;
    if (paused) this.paused.add(voiceId);
    else this.paused.delete(voiceId);
    return true;
  }

  /** Gives a `playSound` that names an asset but no clip or pitch draws its draws. */
  prepare(command: CommandMessage): CommandMessage {
    if (command.type !== "playSound" || !command.assetGuid) return command;
    if (command.clipRoll !== undefined && command.pitchRoll !== undefined) return command;
    this.rng ??= createSeededRng((this.seed() ^ VOICE_STREAM_SALT) >>> 0);
    return {
      ...command,
      clipRoll: command.clipRoll ?? this.rng.nextFloat(),
      pitchRoll: command.pitchRoll ?? this.rng.nextFloat(),
    };
  }

  /** Each live voice and the guid of the object that played it (its emitter), in start order. */
  liveVoiceOwners(): Array<[voiceId: string, ownerGuid: string | null]> {
    return [...this.live.values()].map((voice) => [voice.voiceId, voice.emitterActorGuid ?? null]);
  }

  /**
   * The Scene's objects are gone: the voices to stop, whose owner went with it. `staying` tells whether an owner is still
   * there. One made with Create Object (`created`) lives while something holds it, which the collection at the end of this
   * frame finds out: its voice waits for that (`withoutObject`).
   */
  leaveScene(staying: (ownerGuid: string) => boolean, created: (ownerGuid: string) => EngineObject | undefined): string[] {
    return this.liveVoiceOwners().flatMap(([voiceId, ownerGuid]) => {
      if (ownerGuid && staying(ownerGuid)) return [];
      const object = ownerGuid ? created(ownerGuid) : undefined;
      if (object) this.objectVoices.set(voiceId, object);
      return object ? [] : [voiceId];
    });
  }

  /** After that collection: the voices to stop, whose object nothing held any more. */
  withoutObject(): string[] {
    const ended = [...this.objectVoices].filter(([voiceId, object]) => object.destroyed && this.live.get(voiceId)?.emitterActorGuid === object.guid).map(([voiceId]) => voiceId);
    this.objectVoices.clear();
    return ended;
  }

  /** A stable id for a script Play Sound that names no voice: `script:<n>`, whose `n` is its Sound Handle's Id. */
  scriptVoiceId(): string {
    return `script:${this.nextScriptVoice++}`;
  }

  observe(command: CommandMessage): void {
    if (command.type === "playSound") {
      const voiceId = command.voiceId?.trim();
      // A Play Sound with no asset (an unset Play Sound pin) starts no voice.
      if (!voiceId || !command.assetGuid) return;
      // A replayed voice id restarts and moves to the end of the start order.
      this.drop(voiceId);
      const voice: LiveVoice = {
        voiceId,
        assetGuid: command.assetGuid,
        volume: command.volume,
        ...(command.loop !== undefined ? { loop: command.loop } : {}),
        ...(command.emitterActorGuid ? { emitterActorGuid: command.emitterActorGuid } : {}),
        ...rolls(command),
        startedAt: this.clockSeconds,
      };
      this.live.set(voiceId, voice);
      const pitch = clampPitchMultiplier(command.pitch ?? 1);
      if (pitch !== 1) this.pitches.set(voiceId, pitch);
    } else if (command.type === "stopSound") {
      this.drop(command.voiceId);
    } else if (command.type === "setVoiceGain") {
      const voice = this.live.get(command.voiceId);
      if (voice) voice.volume = command.volume;
    } else if (command.type === "setVoicePitch") {
      if (this.live.has(command.voiceId)) this.pitches.set(command.voiceId, clampPitchMultiplier(command.pitch));
    } else if (command.type === "setChannelVolume") {
      // As the host applies it: only a channel the Audio Mixer lists.
      if (this.mixer?.channels.some((channel) => channel.channelGuid === command.channelGuid)) {
        this.sessionChannelVolumes.set(command.channelGuid, clampAudioGain(command.volume));
      }
    } else if (command.type === "setGlobalVolume") {
      // As the host applies it.
      this.sessionGlobalVolume = command.volume === null ? null : clampAudioGain(command.volume);
    } else if (command.type === "activeScene") {
      // Hosts return the volumes to the Audio Mixer's for every Scene load after the boot Scene's, the same Scene loaded
      // again (a level restart) included. The sounds that ended with the last Scene were stopped one by one.
      if (this.activeSceneLoadId !== undefined && command.sceneLoadId !== this.activeSceneLoadId) {
        this.sessionGlobalVolume = null;
        this.sessionChannelVolumes.clear();
      }
      this.activeSceneLoadId = command.sceneLoadId;
    }
  }

  /** The host finished a non-looping voice. */
  ended(voiceId: string): void {
    this.drop(voiceId);
  }

  private drop(voiceId: string): void {
    this.live.delete(voiceId);
    this.fades.delete(voiceId);
    this.pitches.delete(voiceId);
    this.paused.delete(voiceId);
  }

  /** Voices the runtime holds as playing. */
  get size(): number {
    return this.live.size;
  }

  traceState(): TraceAudioState {
    return {
      voices: [...this.live.values()].map(({ startedAt, ...voice }) => ({
        ...voice,
        elapsedSeconds: Math.max(0, this.clockSeconds - startedAt),
      })),
      nextScriptVoice: this.nextScriptVoice,
    };
  }
}

function rolls(source: Pick<PlaySound, "clipRoll" | "pitchRoll">): Pick<PlaySound, "clipRoll" | "pitchRoll"> {
  return {
    ...(source.clipRoll !== undefined ? { clipRoll: source.clipRoll } : {}),
    ...(source.pitchRoll !== undefined ? { pitchRoll: source.pitchRoll } : {}),
  };
}

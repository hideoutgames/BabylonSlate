import {
  CreateAudioBusAsync,
  CreateAudioEngineAsync,
  CreateSoundAsync,
  CreateSoundBufferAsync,
  CreateStreamingSoundAsync,
  SoundState,
  type AudioBus,
  type AudioParameterRampShape,
  type AudioEngineV2,
  type StaticSound,
  type StaticSoundBuffer,
  type StreamingSound,
} from "@babylonjs/core/AudioV2";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  AUDIO_MUFFLE_LOWPASS_HZ,
  AUDIO_SHARED_REVERB_BUSES,
  estimateDecodedAudioBytes,
  mimeForAudioBytes,
} from "@haptic/assets";
import type {
  AudioPlaybackBackend,
  AudioPlayRequest,
  AudioPose,
  AudioSpatialPlayOptions,
} from "./audio-playback-backend";
import {
  connectParametricReverb,
  type ParametricReverbGraph,
} from "./parametric-reverb";

type LiveAudioSound = StaticSound | StreamingSound;

/** The playback rates Chromium lets a media element take; setting one past them throws. */
const MIN_ELEMENT_RATE = 0.0625;
const MAX_ELEMENT_RATE = 16;

/** The usual output rate, for an estimate made before the audio context exists. */
const DEFAULT_OUTPUT_SAMPLE_RATE = 48_000;

/** The parts of an AudioV2 sound instance a streamed voice watches (`_AbstractSoundInstance` is internal). */
type StreamInstance = {
  readonly state: SoundState;
  readonly onStateChangedObservable: { add(callback: () => void): unknown };
  play(): void;
};

/** The instance a streamed sound's last `play()` started: AudioV2 reports a refused start only on the instance. */
function newestInstance(sound: LiveAudioSound): StreamInstance | null {
  const read = (sound as unknown as { _getNewestInstance?: () => StreamInstance | null })._getNewestInstance;
  return typeof read === "function" ? read.call(sound) : null;
}

function sourceBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function releaseMediaElement(element: HTMLAudioElement): void {
  try {
    element.pause();
  } catch {
    /* tearing down */
  }
  try {
    element.removeAttribute?.("src");
  } catch {
    /* tearing down */
  }
  try {
    element.load?.();
  } catch {
    /* tearing down */
  }
}

function revokeObjectUrlSafely(url: string): void {
  try {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  } catch {
    /* tearing down */
  }
}

/**
 * Largest share of a voice's high band a wall can remove (-20 dB). The lowpass
 * send restores the low band by `muffle / (1 - muffle)`, which must stay finite.
 */
const MAX_VOICE_MUFFLE = 0.9;

function hasRotation(pose: AudioPose): pose is AudioPose & { qx: number; qy: number; qz: number; qw: number } {
  return pose.qx !== undefined && pose.qy !== undefined && pose.qz !== undefined && pose.qw !== undefined;
}

/*
 * Web Audio space is right-handed and the engine's is left-handed, so every pose crosses mirrored in Z: positions and
 * directions negate Z. Unmirrored, left and right still match, but what is in front of the listener sounds behind it,
 * which HRTF makes audible.
 */

/**
 * The Web Audio direction a pose faces, its forward (+Z), which aims its cone; one without a rotation faces +Z.
 * AudioV2 aims a rotation along its +X instead, so the backend gives it this direction and never the emitter's rotation.
 */
function facingToRef(pose: AudioPose | undefined, facing: Vector3): Vector3 {
  if (!pose || !hasRotation(pose)) return facing.set(0, 0, -1);
  const { qx, qy, qz, qw } = pose;
  return facing.set(2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 2 * (qx * qx + qy * qy) - 1);
}

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function webAudioPort(
  node: object | null | undefined,
  key: "_inNode" | "_outNode",
): AudioNode | null {
  if (!node || typeof node !== "object") return null;
  const value = (node as Record<string, unknown>)[key];
  return value && typeof (value as AudioNode).connect === "function"
    ? (value as AudioNode)
    : null;
}

function engineAudioContext(engine: AudioEngineV2): AudioContext | null {
  const value = (engine as { _audioContext?: unknown })._audioContext;
  return value instanceof AudioContext ? value : null;
}

/**
 * Babylon 9 AudioV2 playback. Coverage-excluded like create-engine; unit tests
 * inject {@link FakeAudioPlaybackBackend}.
 */
export class BabylonAudioPlaybackBackend implements AudioPlaybackBackend {
  private engine: AudioEngineV2 | null = null;
  private creating: Promise<AudioEngineV2> | null = null;
  private reverbBus: AudioBus | null = null;
  private reverbGraph: ParametricReverbGraph | null = null;
  private audioContext: AudioContext | null = null;
  private readonly buffers = new Map<string, StaticSoundBuffer>();
  private readonly voices = new Map<string, LiveAudioSound>();
  /** Managed media elements for streamed voices so playbackRate works and stop() releases WebKit decoders. */
  private readonly streamedElements = new Map<string, HTMLAudioElement>();
  /** Blob URLs created directly by this backend (when callers omit sourceUrl); revoked on stop/dispose. */
  private readonly ownedStreamUrls = new Map<string, string>();
  private readonly muffleSends = new Map<string, GainNode>();
  /** Requested gain, distance gain and applied muffle per live voice; all three set its volume. */
  private readonly voiceLevels = new Map<string, { gain: number; attenuation: number; muffle: number }>();
  private muffleFilter: BiquadFilterNode | null = null;
  private paused = false;
  /** Voices a game pause holds; they stay paused when the whole backend resumes. */
  private readonly pausedVoices = new Set<string>();
  private disposed = false;
  private readonly pendingVoices = new Map<string, symbol>();
  /** Created voices waiting for the audio context to run before they start (AudioV2 drops a one-shot otherwise). */
  private readonly heldStarts = new Set<string>();
  /** Paused voices released while the audio context was not running; `runHeldVoices` resumes them once it runs. */
  private readonly heldResumes = new Set<string>();
  /**
   * How far each decoded voice is into its sound: `seconds` when the context's clock read `since` (null while it does not
   * play), moving `rate` seconds a second since. AudioV2 counts only seconds played, so it would resume a pitched sound
   * at the wrong place.
   */
  private readonly positions = new Map<string, { seconds: number; since: number | null; rate: number }>();
  /** Voices that have played: a voice that never started never reports an end. */
  private readonly startedVoices = new Set<string>();
  /** Streamed voices whose media element refused to play (autoplay policy); retried on the next gesture. */
  private readonly blockedVoices = new Set<string>();
  private readonly onContextStateChange = () => this.runHeldVoices();
  /** Live voices created with a panner; only these take poses. */
  private readonly spatialVoices = new Set<string>();
  onVoiceEnded: ((voiceId: string) => void) | null = null;
  onVoiceBlocked: ((voiceId: string, blocked: boolean) => void) | null = null;

  async warmAsync(): Promise<void> {
    await this.ensureEngine();
  }

  async unlockAsync(): Promise<void> {
    this.resumeAudioContext();
    const engine = this.engine ?? (await this.ensureEngine());
    this.resumeAudioContext();
    await engine.unlockAsync();
    this.resumeFromGesture();
  }

  resumeFromGesture(): void {
    this.resumeAudioContext();
    for (const voiceId of this.blockedVoices) {
      const sound = this.voices.get(voiceId);
      if (!sound || this.paused || this.pausedVoices.has(voiceId)) continue;
      // Inside the gesture, so the browser lets the element play; `playing` clears the block.
      const instance = newestInstance(sound);
      if (instance?.state === SoundState.FailedToStart) instance.play();
    }
  }

  estimateDecodedBytes(bytes: Uint8Array): number {
    return estimateDecodedAudioBytes(bytes, this.audioContext?.sampleRate ?? DEFAULT_OUTPUT_SAMPLE_RATE);
  }

  async decode(
    assetGuid: string,
    bytes: Uint8Array,
  ): Promise<{ pcmBytes: number }> {
    const engine = await this.ensureEngine();
    const buffer = await CreateSoundBufferAsync(sourceBuffer(bytes), {}, engine);
    if (this.disposed) {
      (buffer as { dispose?: () => void }).dispose?.();
      throw new Error("Audio backend disposed");
    }
    this.buffers.set(assetGuid, buffer);
    return {
      pcmBytes: Math.max(1, buffer.length * buffer.channelCount * 4),
    };
  }

  async play(request: AudioPlayRequest): Promise<void> {
    // A voice paused before it starts (`setVoicePaused`) keeps its hold: it starts paused.
    this.releaseVoice(request.voiceId);
    const pending = Symbol();
    this.pendingVoices.set(request.voiceId, pending);
    try {
      await this.startVoice(request, () => !this.disposed && this.pendingVoices.get(request.voiceId) === pending);
    } finally {
      // Started, superseded or failed (a rejected decode or sound creation): the request is no longer pending.
      if (this.pendingVoices.get(request.voiceId) === pending) this.pendingVoices.delete(request.voiceId);
    }
  }

  private async startVoice(request: AudioPlayRequest, isCurrent: () => boolean): Promise<void> {
    const engine = await this.ensureEngine();
    if (!isCurrent()) return;
    const spatial = request.spatial?.enabled ? request.spatial : null;
    const attenuation = request.attenuation ?? 1;
    // AudioV2 gives a sound a panner when any spatial option is defined, so a non-spatial voice (music, UI) gets none.
    const spatialOptions = spatial
      ? {
          spatialEnabled: true,
          // No per-voice requestAnimationFrame loop: `setVoicePose` writes the pose and pushes it with `spatial.update()`.
          spatialAutoUpdate: false,
          // The panner only pans: with rolloff 0 every distance model is 1, and the service applies
          // `computeAttenuationGain` (silent at Max Radius) through `setVoiceAttenuation`.
          spatialDistanceModel: "linear" as DistanceModelType,
          spatialRolloffFactor: 0,
          spatialPanningModel: (spatial.spatialisation === "hrtf" ? "HRTF" : "equalpower") as PanningModelType,
          // Placed before it plays, so its first sample is not panned from the origin.
          ...(request.pose ? { spatialPosition: new Vector3(request.pose.x, request.pose.y, -request.pose.z) } : {}),
          spatialOrientation: facingToRef(request.pose, new Vector3()),
          ...(spatial.cone
            ? {
                spatialConeInnerAngle: degreesToRadians(spatial.cone.innerAngle),
                spatialConeOuterAngle: degreesToRadians(spatial.cone.outerAngle),
                spatialConeOuterVolume: spatial.cone.outerGain,
              }
            : {}),
        }
      : {};
    const commonOptions = {
      volume: request.gain * attenuation,
      loop: request.loop,
      maxInstances: 1,
      ...spatialOptions,
      outBus: request.reverbSend ? this.reverbBus : null,
    };

    if (request.playbackMode === "streamed") {
      let url = request.sourceUrl?.trim() ?? "";
      let ownedUrl: string | null = null;
      if (!url) {
        if (request.source.byteLength === 0) {
          throw new Error("Streamed audio request has neither sourceUrl nor bytes.");
        }
        const mime = request.mimeType ?? mimeForAudioBytes(request.source);
        ownedUrl = URL.createObjectURL(new Blob([sourceBuffer(request.source)], { type: mime }));
        url = ownedUrl;
      }
      const element = new Audio();
      element.crossOrigin = "anonymous";
      element.loop = request.loop;
      element.preload = "auto";
      element.src = url;
      // Held from the start, so a `stop` while the element is still loading releases it and its Blob URL at once.
      this.streamedElements.set(request.voiceId, element);
      if (ownedUrl) this.ownedStreamUrls.set(request.voiceId, ownedUrl);
      // Releases what a stop or replay (`releaseVoice`) has not already released.
      const forget = () => {
        if (this.streamedElements.get(request.voiceId) === element) {
          this.streamedElements.delete(request.voiceId);
          releaseMediaElement(element);
        }
        if (ownedUrl && this.ownedStreamUrls.get(request.voiceId) === ownedUrl) {
          this.ownedStreamUrls.delete(request.voiceId);
          revokeObjectUrlSafely(ownedUrl);
        }
      };
      let sound: StreamingSound;
      try {
        sound = await CreateStreamingSoundAsync(
          request.voiceId,
          element,
          { ...commonOptions, preloadCount: 1 },
          engine,
        );
      } catch (error) {
        forget();
        throw error;
      }
      if (!isCurrent()) {
        sound.dispose();
        forget();
        return;
      }
      element.addEventListener?.("playing", () => this.streamPlaying(request.voiceId, sound));
      this.adoptVoice(request, sound, spatial !== null, attenuation);
      return;
    }

    const cacheKey = request.cacheKey ?? (request.clipChunkId ? `${request.assetGuid}:${request.clipChunkId}` : request.assetGuid);
    let buffer = this.buffers.get(cacheKey);
    if (!buffer) {
      buffer = await CreateSoundBufferAsync(
        sourceBuffer(request.source),
        {},
        engine,
      );
      if (this.disposed) {
        (buffer as { dispose?: () => void }).dispose?.();
        return;
      }
      this.buffers.set(cacheKey, buffer);
    }
    if (!isCurrent()) return;
    const sound = await CreateSoundAsync(
      request.voiceId,
      buffer,
      commonOptions,
      engine,
    );
    if (!isCurrent()) {
      sound.dispose();
      return;
    }
    this.adoptVoice(request, sound, spatial !== null, attenuation);
  }

  /** A created sound becomes the voice, and starts now or once the audio context runs. */
  private adoptVoice(request: AudioPlayRequest, sound: LiveAudioSound, spatial: boolean, attenuation: number): void {
    const voiceId = request.voiceId;
    this.pendingVoices.delete(voiceId);
    this.voices.set(voiceId, sound);
    if (spatial) this.spatialVoices.add(voiceId);
    this.voiceLevels.set(voiceId, { gain: request.gain, attenuation, muffle: 0 });
    if (!this.streamedElements.has(voiceId)) this.positions.set(voiceId, { seconds: 0, since: null, rate: 1 });
    sound.onEndedObservable.addOnce(() => {
      // AudioV2 also ends a sound it stopped without starting; only a voice that played reports its end.
      if (this.voices.get(voiceId) === sound && this.startedVoices.has(voiceId)) this.onVoiceEnded?.(voiceId);
    });
    this.startVoicePlayback(voiceId, sound);
  }

  /**
   * Plays a created voice, or holds it while the audio context is not running: AudioV2 stops a one-shot it is asked
   * to play then and marks it failed, so it would never start or end. `runHeldVoices` plays it when the context runs.
   */
  private startVoicePlayback(voiceId: string, sound: LiveAudioSound): void {
    if (this.engine?.state !== "running") {
      this.heldStarts.add(voiceId);
      return;
    }
    this.heldStarts.delete(voiceId);
    const streamed = this.streamedElements.has(voiceId);
    // A level given to it while it was held was a ramp over a silent node, which is lost.
    this.applyVoiceLevel(voiceId, true);
    sound.play();
    if (streamed) {
      // A media element whose play() the browser refuses leaves its instance failed, with no event on the sound.
      const instance = newestInstance(sound);
      instance?.onStateChangedObservable.add(() => {
        if (instance.state === SoundState.FailedToStart) this.streamRefused(voiceId, sound);
      });
    } else {
      this.startedVoices.add(voiceId);
      this.movePosition(voiceId, true);
    }
    if (this.paused || this.pausedVoices.has(voiceId)) this.pauseSound(voiceId, sound);
  }

  private runHeldVoices(): void {
    if (this.disposed || this.engine?.state !== "running") return;
    for (const voiceId of [...this.heldStarts]) {
      const sound = this.voices.get(voiceId);
      if (sound) this.startVoicePlayback(voiceId, sound);
      else this.heldStarts.delete(voiceId);
    }
    for (const voiceId of [...this.heldResumes]) {
      const sound = this.voices.get(voiceId);
      if (sound) this.resumeVoice(voiceId, sound);
      else this.heldResumes.delete(voiceId);
    }
  }

  private streamRefused(voiceId: string, sound: LiveAudioSound): void {
    if (this.voices.get(voiceId) !== sound) return;
    // Pausing right after play() aborts the element's play(); the resume plays it again, so it is not refused.
    if (this.paused || this.pausedVoices.has(voiceId)) return;
    if (this.blockedVoices.has(voiceId)) return;
    this.blockedVoices.add(voiceId);
    this.onVoiceBlocked?.(voiceId, true);
  }

  private streamPlaying(voiceId: string, sound: LiveAudioSound): void {
    if (this.voices.get(voiceId) !== sound) return;
    this.startedVoices.add(voiceId);
    if (this.blockedVoices.delete(voiceId)) this.onVoiceBlocked?.(voiceId, false);
  }

  stop(voiceId: string): void {
    // A stopped voice played again starts unpaused.
    this.pausedVoices.delete(voiceId);
    this.releaseVoice(voiceId);
  }

  /** Stops and releases a voice, keeping whether the game holds it paused. */
  private releaseVoice(voiceId: string): void {
    this.pendingVoices.delete(voiceId);
    this.heldStarts.delete(voiceId);
    this.heldResumes.delete(voiceId);
    this.startedVoices.delete(voiceId);
    this.blockedVoices.delete(voiceId);
    this.disposeMuffleSend(voiceId);
    this.voiceLevels.delete(voiceId);
    this.positions.delete(voiceId);
    this.spatialVoices.delete(voiceId);
    const element = this.streamedElements.get(voiceId);
    if (element) this.streamedElements.delete(voiceId);
    const ownedUrl = this.ownedStreamUrls.get(voiceId);
    if (ownedUrl) this.ownedStreamUrls.delete(voiceId);
    const sound = this.voices.get(voiceId);
    if (sound) {
      this.voices.delete(voiceId);
      try {
        sound.stop();
        sound.dispose();
      } finally {
        if (element) releaseMediaElement(element);
        if (ownedUrl) revokeObjectUrlSafely(ownedUrl);
      }
      return;
    }
    if (element) releaseMediaElement(element);
    if (ownedUrl) revokeObjectUrlSafely(ownedUrl);
  }

  setVoiceGain(voiceId: string, gain: number): void {
    const level = this.voiceLevels.get(voiceId);
    if (!level) return;
    level.gain = gain;
    this.applyVoiceLevel(voiceId);
  }

  setVoiceAttenuation(voiceId: string, gain: number): boolean {
    const level = this.voiceLevels.get(voiceId);
    if (!level) return false;
    // A gain that is not a number is silence, never full volume.
    level.attenuation = Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 0;
    this.applyVoiceLevel(voiceId);
    return true;
  }

  setVoiceSpatial(voiceId: string, options: AudioSpatialPlayOptions): boolean {
    const sound = this.voices.get(voiceId);
    if (!sound || !this.spatialVoices.has(voiceId)) return false;
    const spatial = sound.spatial;
    spatial.panningModel = options.spatialisation === "hrtf" ? "HRTF" : "equalpower";
    // No cone is a full circle at both angles, which never lowers the volume.
    spatial.coneInnerAngle = options.cone ? degreesToRadians(options.cone.innerAngle) : 2 * Math.PI;
    spatial.coneOuterAngle = options.cone ? degreesToRadians(options.cone.outerAngle) : 2 * Math.PI;
    spatial.coneOuterVolume = options.cone ? options.cone.outerGain : 0;
    spatial.update();
    return true;
  }

  setVoicePose(voiceId: string, pose: AudioPose): boolean {
    const sound = this.voices.get(voiceId);
    // Reading `spatial` on a non-spatial sound would give it a panner.
    if (!sound || !this.spatialVoices.has(voiceId)) return false;
    const spatial = sound.spatial;
    spatial.position.set(pose.x, pose.y, -pose.z);
    if (hasRotation(pose)) facingToRef(pose, spatial.orientation);
    // In-place writes reach the panner only through `update()` (auto-update is off).
    spatial.update();
    return true;
  }

  setVoicePlaybackRate(voiceId: string, rate: number): boolean {
    // Not while the element still loads: AudioV2's load() resets its rate, so the write must stay retryable.
    const element = this.voices.has(voiceId) ? this.streamedElements.get(voiceId) : undefined;
    if (element) {
      (element as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;
      element.playbackRate = Math.min(MAX_ELEMENT_RATE, Math.max(MIN_ELEMENT_RATE, rate));
      return true;
    }
    const sound = this.voices.get(voiceId);
    if (!sound) return false;
    const position = this.positions.get(voiceId);
    if (position) {
      this.movePosition(voiceId, position.since !== null);
      position.rate = rate;
    }
    (sound as StaticSound).playbackRate = rate;
    return true;
  }

  setVoiceLoop(voiceId: string, loop: boolean): boolean {
    const sound = this.voices.get(voiceId);
    if (!sound) return false;
    sound.loop = loop;
    return true;
  }

  setListenerPose(pose: AudioPose): boolean {
    const listener = this.engine?.listener;
    if (!listener) return false;
    listener.position.set(pose.x, pose.y, -pose.z);
    // AudioV2 faces the listener's rotation along -Z, as Web Audio does; mirrored in Z it is the camera's +Z.
    if (hasRotation(pose)) listener.rotationQuaternion.set(-pose.qx, -pose.qy, pose.qz, pose.qw);
    // In-place writes reach the AudioContext listener only through `update()` (auto-update is off).
    listener.update();
    return true;
  }

  setReverbWet(wet: number): void {
    this.setReverbProfile({ wet, decay: 0.4, damping: 0.5 });
  }

  setReverbProfile(profile: {
    wet: number;
    decay: number;
    damping: number;
  }): boolean {
    if (this.reverbGraph) {
      this.reverbGraph.setProfile(profile);
      return true;
    }
    if (!this.reverbBus) return false;
    this.reverbBus.volume = profile.wet;
    return true;
  }

  setVoiceMuffle(voiceId: string, factor: number): boolean {
    const sound = this.voices.get(voiceId);
    const level = this.voiceLevels.get(voiceId);
    if (!sound || !level) return false;
    const amount = Number.isFinite(factor) ? Math.min(MAX_VOICE_MUFFLE, Math.max(0, factor)) : 0;
    if (amount > 0 && !this.muffleSends.has(voiceId)) {
      const out = webAudioPort(sound, "_outNode");
      const filter = this.ensureMuffleFilter();
      const context = this.audioContext;
      // Without the lowpass send, lowering the dry level would only make it quieter.
      if (!out || !filter || !context) return false;
      const send = context.createGain();
      send.gain.value = 0;
      out.connect(send);
      send.connect(filter);
      this.muffleSends.set(voiceId, send);
    }
    level.muffle = this.muffleSends.has(voiceId) ? amount : 0;
    this.applyVoiceLevel(voiceId);
    return true;
  }

  /**
   * The send taps the voice after its volume and AudioV2's dry route stays
   * connected, so muffling lowers the dry level (the high band) by the factor
   * while the lowpass send brings the low band back to the requested gain.
   * The distance gain scales the voice before every route (dry, muffle send and
   * reverb bus), as the panner's distance model did. AudioV2 ramps each volume
   * write over its parameter ramp (10 ms), so per-snapshot changes do not click.
   */
  private applyVoiceLevel(voiceId: string, atOnce = false): void {
    const sound = this.voices.get(voiceId);
    const level = this.voiceLevels.get(voiceId);
    if (!sound || !level) return;
    const volume = level.gain * level.attenuation * (1 - level.muffle);
    if (atOnce) sound.setVolume(volume, { shape: "none" as AudioParameterRampShape });
    else sound.volume = volume;
    const send = this.muffleSends.get(voiceId);
    if (send) send.gain.value = level.muffle / (1 - level.muffle);
  }

  setPaused(paused: boolean): void {
    if (this.paused !== paused) {
      // Set first: resuming the context can start held voices at once, and they read it.
      this.paused = paused;
      let usedSoundPause = false;
      for (const [voiceId, sound] of this.voices) {
        // A held voice has not played: pausing it would make its later play() a resume of nothing.
        if (this.heldStarts.has(voiceId)) continue;
        if (paused) {
          this.heldResumes.delete(voiceId);
          usedSoundPause = this.pauseSound(voiceId, sound) || usedSoundPause;
        } else if (!this.pausedVoices.has(voiceId)) this.resumeVoice(voiceId, sound);
      }
      if (paused && !usedSoundPause) {
        void this.audioContext?.suspend().catch(() => { /* The next lifecycle event can retry. */ });
      }
    }
    if (!paused) this.resumeAudioContext();
  }

  disposeBuffer(cacheKey: string): void {
    const buffer = this.buffers.get(cacheKey);
    if (!buffer) return;
    this.buffers.delete(cacheKey);
    const disposable = buffer as { dispose?: () => void };
    try {
      disposable.dispose?.();
    } catch {
      /* LRU must still drop the map entry */
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingVoices.clear();
    this.pausedVoices.clear();
    this.audioContext?.removeEventListener?.("statechange", this.onContextStateChange);
    for (const voiceId of [...this.voices.keys()]) {
      try {
        this.stop(voiceId);
      } catch {
        this.voices.delete(voiceId);
      }
    }
    for (const element of this.streamedElements.values()) {
      releaseMediaElement(element);
    }
    this.streamedElements.clear();
    for (const url of this.ownedStreamUrls.values()) {
      revokeObjectUrlSafely(url);
    }
    this.ownedStreamUrls.clear();
    this.buffers.clear();
    try {
      this.reverbGraph?.dispose();
    } catch {
      /* Play stop must still finish. */
    }
    this.reverbGraph = null;
    try {
      this.reverbBus?.dispose();
    } catch {
      /* keep tearing down */
    }
    this.reverbBus = null;
    for (const voiceId of [...this.muffleSends.keys()]) {
      this.disposeMuffleSend(voiceId);
    }
    try {
      this.muffleFilter?.disconnect();
    } catch {
      /* keep tearing down */
    }
    this.muffleFilter = null;
    try {
      this.engine?.dispose();
    } catch {
      /* keep tearing down */
    }
    this.engine = null;
    this.creating = null;
    this.audioContext = null;
    this.paused = false;
  }

  resumeContext(): void {
    const ctx = this.audioContext;
    if (!ctx || this.disposed) return;
    // WebKit also exposes "interrupted", outside older DOM typings.
    if (ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => { /* A later user gesture may be required. */ });
    }
  }

  private resumeAudioContext(): void {
    this.resumeContext();
  }

  setVoicePaused(voiceId: string, paused: boolean): void {
    if (paused) this.pausedVoices.add(voiceId);
    else this.pausedVoices.delete(voiceId);
    // A whole-backend pause holds every voice; its resume applies the held set.
    if (this.paused) return;
    const sound = this.voices.get(voiceId);
    if (!sound || this.heldStarts.has(voiceId)) return;
    if (paused) {
      this.heldResumes.delete(voiceId);
      this.pauseSound(voiceId, sound);
    } else this.resumeVoice(voiceId, sound);
  }

  /** Brings a decoded voice's position up to now; `playing` is whether it moves on from here. */
  private movePosition(voiceId: string, playing: boolean): void {
    const position = this.positions.get(voiceId);
    if (!position) return;
    const now = this.audioContext?.currentTime ?? 0;
    if (position.since !== null) position.seconds += (now - position.since) * position.rate;
    position.since = playing ? now : null;
  }

  /**
   * Where a paused voice goes on. AudioV2 counts the seconds it played, whatever its pitch and however often a streamed
   * sound looped: a sound at double pitch would play part of itself again, and looping music past its first pass would
   * start over at every pause.
   */
  private pausedPosition(voiceId: string, sound: LiveAudioSound): number | null {
    const element = this.streamedElements.get(voiceId);
    if (element) return element.currentTime;
    const position = this.positions.get(voiceId);
    const duration = (sound as StaticSound).buffer?.duration;
    if (!position || !(duration > 0)) return null;
    // Just short of the end, where a sound paused as it finished ends at once: at the end AudioV2 would start it over.
    return sound.loop ? position.seconds % duration : Math.min(position.seconds, duration * (1 - 1e-6));
  }

  private pauseSound(voiceId: string, sound: LiveAudioSound): boolean {
    if (typeof sound.pause !== "function") return false;
    this.movePosition(voiceId, false);
    try {
      sound.pause();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resumes a paused voice, or holds the resume while the audio context is not running (an interruption that has just
   * ended): AudioV2 then leaves a decoded one-shot silent for good, and stops a streamed one as if it had ended.
   */
  private resumeVoice(voiceId: string, sound: LiveAudioSound): void {
    if (this.engine?.state !== "running") {
      this.heldResumes.add(voiceId);
      return;
    }
    this.heldResumes.delete(voiceId);
    this.resumeSound(voiceId, sound);
  }

  private resumeSound(voiceId: string, sound: LiveAudioSound): void {
    if (typeof sound.resume !== "function") return;
    try {
      const at = newestInstance(sound)?.state === SoundState.Paused ? this.pausedPosition(voiceId, sound) : null;
      if (at !== null) sound.currentTime = at;
      // Chromium drops a ramp whose time passes while nothing plays through the node: what was set meanwhile is set again.
      this.applyVoiceLevel(voiceId, true);
      this.movePosition(voiceId, true);
      sound.resume();
      // A streamed instance paused before its element began playing is left failed, which resume() skips.
      const instance = newestInstance(sound);
      if (instance?.state === SoundState.FailedToStart) instance.play();
    } catch {
      /* tearing down */
    }
  }

  private async ensureEngine(): Promise<AudioEngineV2> {
    if (this.disposed) throw new Error("Audio backend disposed");
    if (this.engine) return this.engine;
    if (this.creating) return this.creating;
    this.creating = this.createEngine();
    try {
      const engine = await this.creating;
      if (this.disposed) {
        engine.dispose();
        throw new Error("Audio backend disposed");
      }
      this.engine = engine;
      return this.engine;
    } finally {
      this.creating = null;
    }
  }

  private async createEngine(): Promise<AudioEngineV2> {
    const engine = await CreateAudioEngineAsync({
      disableDefaultUI: true,
      resumeOnInteraction: false,
      resumeOnPause: false,
      listenerEnabled: true,
      // `setListenerPose` pushes each pose, so the listener runs no requestAnimationFrame loop either.
      listenerAutoUpdate: false,
    });
    if (this.disposed) {
      engine.dispose();
      throw new Error("Audio backend disposed");
    }
    this.audioContext = engineAudioContext(engine);
    // A held voice starts when the context runs again (resume after a pause, an interruption or a hidden page).
    this.audioContext?.addEventListener?.("statechange", this.onContextStateChange);
    for (let i = 0; i < AUDIO_SHARED_REVERB_BUSES; i += 1) {
      const bus = await CreateAudioBusAsync(
        i === 0 ? "environmentReverb" : `environmentReverb-${i}`,
        {
          volume: 1,
          ...(engine.defaultMainBus ? { outBus: engine.defaultMainBus } : {}),
        },
        engine,
      );
      if (this.disposed) {
        bus.dispose();
        engine.dispose();
        throw new Error("Audio backend disposed");
      }
      this.reverbBus = bus;
    }
    this.attachParametricReverb(engine);
    return engine;
  }

  private attachParametricReverb(engine: AudioEngineV2): void {
    const context = this.audioContext;
    const busOut = webAudioPort(this.reverbBus, "_outNode");
    const mainIn =
      webAudioPort(engine.mainOut, "_inNode") ??
      webAudioPort(engine.defaultMainBus, "_inNode");
    if (!context || !busOut || !mainIn) return;
    // Add a wet send only. Disconnecting AudioV2's private ports hung Play Stop.
    try {
      this.reverbGraph = connectParametricReverb(context, busOut, mainIn);
    } catch {
      this.reverbGraph = null;
    }
  }

  private ensureMuffleFilter(): BiquadFilterNode | null {
    if (this.muffleFilter) return this.muffleFilter;
    const context = this.audioContext;
    const engine = this.engine;
    const mainIn =
      webAudioPort(engine?.mainOut, "_inNode") ??
      webAudioPort(engine?.defaultMainBus, "_inNode");
    if (!context || !mainIn) return null;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = AUDIO_MUFFLE_LOWPASS_HZ;
    filter.connect(mainIn);
    this.muffleFilter = filter;
    return filter;
  }

  private disposeMuffleSend(voiceId: string): void {
    const send = this.muffleSends.get(voiceId);
    if (!send) return;
    try {
      send.disconnect();
    } catch {
      /* voice already gone */
    }
    this.muffleSends.delete(voiceId);
  }
}

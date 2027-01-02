import {
  AUDIO_MAX_CONCURRENT_VOICES,
  AUDIO_PRE_UNLOCK_QUEUE_CAP,
  AUDIO_DEFAULT_SOURCE_CHUNK,
  AUDIO_STREAMED_VOICE_ESTIMATE_BYTES,
  AUDIO_VOICE_START_TIMEOUT_MS,
  clampAudioGain,
  clampPitchMultiplier,
  computeAttenuationGain,
  computeDopplerPlaybackRate,
  createDefaultAudioPayload,
  decodeAudioReverbChunk,
  flattenAudioReverbField,
  interpolateAudioReverb,
  isDryAudioReverbFallback,
  mimeForAudioBytes,
  normalizeAudioPayload,
  occlusionFactor,
  pickWeightedAudioClip,
  resolveAudioPitch,
  audioClipCacheKey,
  resolveAudioPlayback,
  sanitizeAudioLibrary,
  type AudioChannelPayload,
  type AudioMixerPayload,
  type AudioPayload,
  type AudioReverbField,
  type AudioReverbOccupancy,
  type ResolvedSoundAttenuation,
  type SoundAttenuationLibraryEntry,
} from "@haptic/assets";
import type { CommandMessage, VoiceOffset } from "@haptic/bridge";
import { multiplyQuatsRaw, rotateVectorRawInto, UNITS_PER_METRE } from "@haptic/core";
import type { AudioDebugVoiceSnapshot } from "./audio-debug";
import { AudioBufferCache } from "./audio-buffer-cache";
import { assetMessageLabel, reasonSuffix } from "./asset-message-label";
import type { NativePreparationPriority, NativePreparationScheduler } from "./native-preparation";
import { attachAudioLifecycle } from "./audio-lifecycle";
import type {
  AudioPlaybackBackend,
  AudioPlayRequest,
  AudioPose,
  AudioSpatialPlayOptions,
} from "./audio-playback-backend";

const EMPTY_AUDIO_BYTES = new Uint8Array(0);
/** Where a spatial voice's panner sits until a pose lands on it. */
/** In a 2D Scene a sound points somewhere on X and Y from a twentieth of a degree off Z: less is what rounding leaves of a turn. */
const LEAST_AIM = 1e-3;
/** And is beside the listener from a hundredth of a millimetre. */
const LEAST_DISTANCE = 1e-5 * UNITS_PER_METRE;
const ORIGIN_POSE: Readonly<AudioPose> = { x: 0, y: 0, z: 0 };

export type AudioDiagnostic = {
  code: string;
  message: string;
  assetGuid?: string;
};

export type AudioSourceBytesLoader = (request: {
  assetGuid: string;
  chunkId: string;
  revision?: string;
}) => Promise<Uint8Array | null | undefined>;
export type AudioStreamUrlResolver = (request: {
  assetGuid: string;
  chunkId: string;
  revision?: string;
}) => string | null | undefined;
export type AudioAssetPreparer = (guid: string, request: { consumer: string; signal: AbortSignal }) => Promise<() => void>;

export type AudioLibrary = {
  mixerGuid: string | null;
  mixers: ReadonlyMap<string, AudioMixerPayload>;
  channels: ReadonlyMap<string, AudioChannelPayload>;
  audio: ReadonlyMap<string, AudioPayload>;
  /** Each Sound Attenuation with its Custom falloff curve resolved when the library was built. */
  attenuations: ReadonlyMap<string, SoundAttenuationLibraryEntry>;
  /** Registry/container revision, including the clip hashes. Live voices keep their generation. */
  sourceRevisions?: ReadonlyMap<string, string>;
};

/**
 * The selected Audio Mixer's volumes, as the game's load sends them (Get Global Volume, Get Channel Volume); null when
 * the library selects none.
 */
export function selectedAudioMixerVolumes(library: Pick<AudioLibrary, "mixerGuid" | "mixers"> | undefined):
  { globalVolume: number; channels: Array<{ channelGuid: string; volume: number }> } | null {
  const mixer = library?.mixerGuid ? library.mixers.get(library.mixerGuid) : undefined;
  return mixer
    ? { globalVolume: mixer.globalVolume, channels: mixer.channels.map(({ channelGuid, volume }) => ({ channelGuid, volume })) }
    : null;
}

/** What selection helpers (attenuation rings) read from an audio library: Audio routing and the radii. */
export type AudioSelectionLibrary = {
  audio: AudioLibrary["audio"];
  attenuations: ReadonlyMap<string, Pick<SoundAttenuationLibraryEntry, "innerRadius" | "maxRadius">>;
};

type AudioStats = {
  unlocked: boolean;
  queued: number;
  voices: number;
  streamedVoices: number;
  streamedBytes: number;
  lastGain: number | null;
  lastDistance: number | null;
  wet: number;
  accountedBytes: number;
  inFlightBytes?: number;
  debugVoices?: AudioDebugVoiceSnapshot[];
};

export const audioStats: AudioStats = {
  unlocked: false,
  queued: 0,
  voices: 0,
  streamedVoices: 0,
  streamedBytes: 0,
  lastGain: null,
  lastDistance: null,
  wet: 0,
  accountedBytes: 0,
};

type QueuedCommand = Extract<
  CommandMessage,
  | { type: "playSound" }
  | { type: "stopSound" }
  | { type: "setVoiceGain" }
  | { type: "setVoicePitch" }
  | { type: "setVoiceOffset" }
  | { type: "setVoicePaused" }
  | { type: "setChannelVolume" }
  | { type: "setGlobalVolume" }
>;

type LiveVoice = {
  voiceId: string;
  assetGuid: string;
  cacheKey: string;
  streamed: boolean;
  streamedUrlKey: string | null;
  playCallVolume: number;
  emitterActorGuid: string | null;
  spatial: AudioSpatialPlayOptions | null;
  gain: number;
  /**
   * The distance gain playback applies (`computeAttenuationGain` from where the voice's panner is to the listener);
   * 1 for a non-spatial voice.
   */
  attenuation: number;
  /** The Audio asset's pitch draw times the play call's multiplier (Set Sound Pitch); Doppler composes on top. */
  pitch: number;
  /** The Audio asset's pitch draw alone. */
  assetPitch: number;
  /** Play Sound at Location: the fixed spatial position used instead of the emitter's pose. */
  fixedPose: AudioPose | null;
  /** Play Sound Attached: where the voice is on its emitter, null at the emitter itself. */
  offset: VoiceOffset | null;
  /** The emitter's place as the voice was played, for the time no snapshot has one. */
  emitterPlace: AudioPose | null;
  /** The bone or socket of its emitter's model it follows. */
  bone: string | null;
  /** The point of the world it starts at, until its bone is there to take it along (`offset`). */
  boneWorld: VoiceOffset | null;
  /** Where that puts the voice now: scratch of `voiceEmitterPose`. */
  offsetPose: AudioPose | null;
  reverbSend: boolean;
  muffleThroughWalls: boolean;
  previousPose: AudioPose | null;
  clipName: string | null;
  loop: boolean;
  releaseSource?: () => void;
  /**
   * The pose, muffle and playback rate the backend last took for this voice (null: none landed yet). A refresh
   * resends one only when its value differs; every write of these goes through the `sendVoice…` methods.
   */
  sentPose: AudioPose | null;
  sentMuffle: number | null;
  sentRate: number | null;
  sentAttenuation: number | null;
  /** The emitter, listener and occupancy grid the voice's last occlusion factor was traced for. */
  occlusion: {
    ex: number; ey: number; ez: number; lx: number; ly: number; lz: number;
    occupancy: AudioReverbOccupancy | null | undefined; factor: number;
  } | null;
};

/** A voice whose start settles off the command chain, with the timer that fails it. */
type PendingStart = {
  voice: LiveVoice;
  timer: ReturnType<typeof setTimeout>;
  /** Resolves when the start settles: started, failed, timed out or cancelled. */
  settled: Promise<void>;
  settle: () => void;
};

/** A play whose start is still settling; its `playSound` settles (`settlePlay`) when `settled` resolves. */
type StartTicket = { settled: Promise<void> };

/** Whether two poses hold the same position and (possibly absent) rotation. */
function samePose(a: AudioPose, b: AudioPose): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z &&
    a.qx === b.qx && a.qy === b.qy && a.qz === b.qz && a.qw === b.qw;
}

/** `pose`'s values in `into` (a new pose without one): callers reuse their pose objects between snapshots. */
function copyPose(pose: AudioPose, into: AudioPose | null): AudioPose {
  const copy = into ?? { x: 0, y: 0, z: 0 };
  copy.x = pose.x; copy.y = pose.y; copy.z = pose.z;
  copy.qx = pose.qx; copy.qy = pose.qy; copy.qz = pose.qz; copy.qw = pose.qw;
  return copy;
}

function emptyLibrary(): AudioLibrary {
  return {
    mixerGuid: null,
    mixers: new Map(),
    channels: new Map(),
    audio: new Map(),
    attenuations: new Map(),
  };
}

/** What a spatial voice plays with from a resolved Sound Attenuation. */
function spatialPlayOptions(attenuation: ResolvedSoundAttenuation): AudioSpatialPlayOptions {
  return {
    enabled: true,
    innerRadius: attenuation.innerRadius,
    maxRadius: attenuation.maxRadius,
    curve: attenuation.curve,
    spatialisation: attenuation.spatialisation,
    cone: attenuation.cone,
    doppler: attenuation.doppler,
  };
}

/** Whether a live voice's panner needs `setVoiceSpatial`: its spatialisation or cone changed. */
function pannerChanged(a: AudioSpatialPlayOptions, b: AudioSpatialPlayOptions): boolean {
  if (a.spatialisation !== b.spatialisation) return true;
  const ca = a.cone ?? null;
  const cb = b.cone ?? null;
  if (ca === null || cb === null) return ca !== cb;
  return ca.innerAngle !== cb.innerAngle || ca.outerAngle !== cb.outerAngle || ca.outerGain !== cb.outerGain;
}

function isAudioCommand(command: CommandMessage): command is QueuedCommand {
  return (
    command.type === "playSound" ||
    command.type === "stopSound" ||
    command.type === "setVoiceGain" ||
    command.type === "setVoicePitch" ||
    command.type === "setVoiceOffset" ||
    command.type === "setVoicePaused" ||
    command.type === "setChannelVolume" ||
    command.type === "setGlobalVolume"
  );
}

/** Whether `next` sets again what the waiting `earlier` sets: the same setting of the same voice or channel, or the master volume. */
function supersedesQueued(next: QueuedCommand, earlier: QueuedCommand): boolean {
  if (next.type !== earlier.type || next.type === "playSound" || next.type === "stopSound") return false;
  if ("voiceId" in next) return next.voiceId === (earlier as typeof next).voiceId;
  return !("channelGuid" in next) || next.channelGuid === (earlier as typeof next).channelGuid;
}

/** The voice whose sound `command` changes or stops; null for a play and for a channel's or the master's volume. */
function changedVoice(command: QueuedCommand): string | null {
  return command.type !== "playSound" && "voiceId" in command ? command.voiceId.trim() : null;
}

type PlaySoundCommand = Extract<CommandMessage, { type: "playSound" }>;

/** A play call's pitch multiplier: 0.25 to 4, as an Audio asset's own pitch; 1 when not a finite number. */
/** Play Sound at Location's position, or null when absent or not finite. */
function finitePose(location: PlaySoundCommand["location"]): AudioPose | null {
  if (!location || ![location.x, location.y, location.z].every(Number.isFinite)) return null;
  return { x: location.x, y: location.y, z: location.z };
}

/** Play Sound Attached's offset, or null (the emitter itself) when absent or not finite. */
function finiteOffset(offset: VoiceOffset | undefined): VoiceOffset | null {
  return offset && [offset.x, offset.y, offset.z, offset.qx, offset.qy, offset.qz, offset.qw].every(Number.isFinite) ? offset : null;
}

/** `offset` from `emitter`, in its axes, written to `into`. */
function offsetPlace(emitter: AudioPose, offset: VoiceOffset, into: AudioPose): AudioPose {
  const turn = { x: emitter.qx ?? 0, y: emitter.qy ?? 0, z: emitter.qz ?? 0, w: emitter.qw ?? 1 };
  const at = rotateVectorRawInto(turn, offset.x, offset.y, offset.z, { x: 0, y: 0, z: 0 });
  const facing = multiplyQuatsRaw(turn, { x: offset.qx, y: offset.qy, z: offset.qz, w: offset.qw });
  into.x = emitter.x + at.x; into.y = emitter.y + at.y; into.z = emitter.z + at.z;
  into.qx = facing.x; into.qy = facing.y; into.qz = facing.z; into.qw = facing.w;
  return into;
}

/** Where `place` is from `emitter`, in its axes: what `offsetPlace` takes back to it. */
function offsetFrom(emitter: AudioPose, place: VoiceOffset): VoiceOffset {
  const back = { x: -(emitter.qx ?? 0), y: -(emitter.qy ?? 0), z: -(emitter.qz ?? 0), w: emitter.qw ?? 1 };
  const at = rotateVectorRawInto(back, place.x - emitter.x, place.y - emitter.y, place.z - emitter.z, { x: 0, y: 0, z: 0 });
  const turn = multiplyQuatsRaw(back, { x: place.qx, y: place.qy, z: place.qz, w: place.qw });
  return { x: at.x, y: at.y, z: at.z, qx: turn.x, qy: turn.y, qz: turn.z, qw: turn.w };
}

/** What the voice cap ranks a voice by, and the queue a play that waits for the first gesture. */
type VoiceRank = Pick<LiveVoice, "spatial" | "gain" | "attenuation" | "loop">;

/**
 * Whether the voice cap cuts `newer` before `older` (`newer` started later): spatial before non-spatial, then lower
 * gain × distance gain, then a one-shot before a looping voice. A full tie keeps `older` as the one cut.
 */
function cutsBefore(newer: VoiceRank, older: VoiceRank): boolean {
  if ((newer.spatial === null) !== (older.spatial === null)) return newer.spatial !== null;
  const newerLevel = newer.gain * newer.attenuation;
  const olderLevel = older.gain * older.attenuation;
  if (newerLevel !== olderLevel) return newerLevel < olderLevel;
  return !newer.loop && older.loop;
}

/** A runtime draw as the random source of one choice; without one the host draws. */
function drawOr(roll: number | undefined, random: () => number): () => number {
  return typeof roll === "number" && Number.isFinite(roll) ? () => roll : random;
}

function clampAudioScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (value < 0) return 0;
  if (value > 2) return 2;
  return value;
}

function scaleReverbAmount(value: number, scale: number): number {
  const scaled = value * scale;
  if (scaled < 0) return 0;
  if (scaled > 1) return 1;
  return scaled;
}

/**
 * Main-thread AudioV2 owner shared by overlay Play and the exported player.
 * Unit tests inject {@link FakeAudioPlaybackBackend}; browsers use the real
 * Babylon backend.
 */
export class AudioService {
  private readonly backend: AudioPlaybackBackend;
  private readonly cache: AudioBufferCache;
  /** This session's eviction listener, removed on dispose: a shared cache outlives the session. */
  private readonly evictListener = (guid: string): void => this.releaseEvictedClip(guid);
  private readonly ownedCache: boolean;
  private readonly onDiagnostic?: (diagnostic: AudioDiagnostic) => void;
  private readonly assetName?: (guid: string) => string | undefined;
  private readonly onVoiceEnded?: (voiceId: string, dropped?: boolean) => void;
  private readonly onAssetReady?: (guid: string) => void;
  private readonly loadSourceBytes?: AudioSourceBytesLoader;
  private readonly resolveStreamUrl?: AudioStreamUrlResolver;
  private readonly prepareAsset?: AudioAssetPreparer;
  private readonly preparation?: NativePreparationScheduler;
  private readonly decodeController = new AbortController();
  private readonly preparingVoices = new Map<string, AbortController>();
  /** Each named voice's `playSound`s accepted and not yet settled. */
  private readonly pendingPlays = new Map<string, readonly PlaySoundCommand[]>();
  /** Those of them a stop came for before their turn: they start nothing. */
  private readonly stoppedPlays = new WeakSet<PlaySoundCommand>();
  private maxVoices: number;
  private library: AudioLibrary = emptyLibrary();
  /** The library's attenuations with their falloff curves resolved (`sanitizeAudioLibrary`). */
  private attenuations: ReadonlyMap<string, ResolvedSoundAttenuation> = new Map();
  private readonly sourceBytes = new Map<string, Uint8Array>();
  /** Ref-counted Blob URLs for streamed clips when no direct stream URL was provided. */
  private readonly streamedUrls = new Map<string, { url: string; mimeType: string; refs: number; bytes: number }>();
  private readonly decodedLoads = new Map<string, Promise<Uint8Array>>();
  private readonly retiredClipKeys = new Set<string>();
  private readonly sourceLoads = new Map<string, Promise<Uint8Array | null>>();
  private readonly sessionChannelVolumes = new Map<string, number>();
  private readonly actorSlots = new Map<string, number>();
  /** Latest pose of each emitter slot; see {@link collectEmitterSlots}. */
  private readonly slotPoses = new Map<number, AudioPose>();
  private emitterPoseSource: ((slotId: number) => AudioPose | undefined) | null = null;
  private bonePoseSource: ((slotId: number, bone: string) => AudioPose | undefined) | null = null;
  /** Snapshots applied: what a waiting play's own place (`emitterPlace`) is older than. */
  private snapshotsApplied = 0;
  /** The snapshot each waiting play was accepted after. */
  private readonly acceptedAt = new WeakMap<PlaySoundCommand, number>();
  /** Where each waiting play's sound was as its emitter went, before it could start. */
  private readonly departed = new WeakMap<PlaySoundCommand, AudioPose>();
  private readonly voices = new Map<string, LiveVoice>();
  /**
   * Streamed voices still starting (their media element loading). They hold no place on the command chain, so other
   * voices' commands run meanwhile; commands for the voice itself still apply to it (`stopVoice` cancels the start).
   */
  private readonly pendingStarts = new Map<string, PendingStart>();
  /** Accepted voices the browser refused to start, each with the timer that fails it unless a gesture lets it play. */
  private readonly blockedVoices = new Map<string, { voice: LiveVoice; timer: ReturnType<typeof setTimeout> }>();
  private queue: QueuedCommand[] = [];
  private unlocked = false;
  private unlocking: Promise<void> | null = null;
  private work: Promise<void> = Promise.resolve();
  private generation = 0;
  private disposed = false;
  private sessionGlobalVolume: number | null = null;
  private readonly lifecycle: ReturnType<typeof attachAudioLifecycle>;
  private lastGain: number | null = null;
  private lastDistance: number | null = null;
  private wet = 0;
  private voiceSeq = 0;
  private listener: AudioPose = { x: 0, y: 0, z: 0 };
  /**
   * Whether a listener pose has arrived. Until one has, `listener` is only a placeholder, so spatial voices are
   * silent rather than attenuated from the world origin; the first sync gives them their true gain.
   */
  private listenerKnown = false;
  private reverbField: AudioReverbField | null = null;
  /** The field as it was baked; `reverbField` is it as the Scene hears it (`setTwoDScene`). */
  private bakedReverb: AudioReverbField | null = null;
  /** A 2D Scene: sounds and the listener are on X and Y alone, whatever their depth. */
  private twoDScene = false;
  /** A pose on the plane, reused between voices. */
  private readonly flatPose: AudioPose = { x: 0, y: 0, z: 0 };
  /** The listener pose the backend last took (null: none landed yet), in a store reused between writes. */
  private sentListener: AudioPose | null = null;
  private readonly sentListenerStore: AudioPose = { x: 0, y: 0, z: 0 };
  /** The reverb profile the backend last took, and the inputs the unscaled profile was last resolved from. */
  private readonly sentReverb = { landed: false, wet: 0, decay: 0, damping: 0 };
  private readonly reverbResolved = {
    valid: false, anySend: false, field: null as AudioReverbField | null,
    x: 0, y: 0, z: 0, wet: 0, decay: 0, damping: 0,
  };
  private readonly now: () => number;
  private lastSnapshotAt: number | null = null;
  private readonly random: () => number;
  private showAudioDebug = false;
  private projectAudio = {
    occlusionEnabled: true,
    reverbWetScale: 1,
    reverbDecayScale: 1,
    reverbDampingScale: 1,
  };

  constructor(options: {
    backend: AudioPlaybackBackend;
    cache?: AudioBufferCache;
    onDiagnostic?: (diagnostic: AudioDiagnostic) => void;
    /** An asset's name by guid, for messages that name it. */
    assetName?: (guid: string) => string | undefined;
    /** A voice played to its end, or (`dropped`) never started, or was stolen at the voice cap. */
    onVoiceEnded?: (voiceId: string, dropped?: boolean) => void;
    onAssetReady?: (guid: string) => void;
    loadSourceBytes?: AudioSourceBytesLoader;
    resolveStreamUrl?: AudioStreamUrlResolver;
    prepareAsset?: AudioAssetPreparer;
    preparation?: NativePreparationScheduler;
    now?: () => number;
    random?: () => number;
    maxVoices?: number;
    lifecycleTarget?: EventTarget;
  }) {
    this.backend = options.backend;
    this.ownedCache = !options.cache;
    this.cache = options.cache ?? new AudioBufferCache();
    this.maxVoices = Math.max(1, options.maxVoices ?? AUDIO_MAX_CONCURRENT_VOICES);
    this.cache.addEvictListener(this.evictListener);
    this.onDiagnostic = options.onDiagnostic;
    this.assetName = options.assetName;
    this.onVoiceEnded = options.onVoiceEnded;
    this.onAssetReady = options.onAssetReady;
    this.loadSourceBytes = options.loadSourceBytes;
    this.resolveStreamUrl = options.resolveStreamUrl;
    this.prepareAsset = options.prepareAsset;
    this.preparation = options.preparation;
    this.now = options.now ?? (() => performance.now());
    this.random = options.random ?? Math.random;
    this.lifecycle = attachAudioLifecycle(this.backend, options.lifecycleTarget);
    this.backend.onVoiceEnded = (voiceId) => {
      const voice = this.voices.get(voiceId);
      if (!voice || voice.loop) return;
      this.stopVoice(voiceId);
      this.onVoiceEnded?.(voiceId);
    };
    this.backend.onVoiceBlocked = (voiceId, blocked) => this.voiceBlocked(voiceId, blocked);
    this.publishStats();
    void this.backend.warmAsync().catch(() => undefined);
  }

  setLibrary(library: AudioLibrary, preserveSession = false): void {
    for (const [guid, payload] of this.library.audio) if (!library.audio.has(guid) ||
      this.library.sourceRevisions?.get(guid) !== library.sourceRevisions?.get(guid)) {
      this.sourceBytes.delete(guid);
      for (const clip of normalizeAudioPayload(payload).clips) {
        const key = this.clipKey(guid, clip.chunkId);
        this.sourceBytes.delete(key);
        const removed = this.cache.removeUnreferenced(key);
        if (!removed || this.decodedLoads.has(key)) this.retiredClipKeys.add(key);
      }
    }
    const sanitized = sanitizeAudioLibrary({
      audio: library.audio,
      channels: library.channels,
      attenuations: library.attenuations,
      nameOf: this.assetName,
    });
    for (const diagnostic of sanitized.diagnostics) {
      this.onDiagnostic?.({
        code: diagnostic.code,
        message: diagnostic.message,
        assetGuid: diagnostic.guid,
      });
    }
    this.library = {
      ...library,
      audio: sanitized.audio,
      channels: sanitized.channels,
    };
    this.attenuations = sanitized.attenuations;
    for (const [guid, audio] of this.library.audio) for (const clip of normalizeAudioPayload(audio).clips)
      this.retiredClipKeys.delete(this.clipKey(guid, clip.chunkId));
    if (!preserveSession) {
      this.sessionChannelVolumes.clear();
      this.sessionGlobalVolume = null;
    }
    if (this.voices.size > 0) this.refreshLiveVoicesFromLibrary();
  }

  /**
   * Live voices take the replaced library's settings: each spatial voice re-resolves its Sound Attenuation (radii,
   * falloff, cone, spatialisation, Doppler), and every voice's gain and distance gain are recomputed. A voice keeps
   * whether it is spatial (a panner is fixed when the voice starts), so a spatial voice whose Audio no longer names
   * an attenuation the library holds keeps the settings it had.
   */
  private refreshLiveVoicesFromLibrary(): void {
    for (const voice of this.voices.values()) {
      if (!voice.spatial) continue;
      const guid = this.library.audio.get(voice.assetGuid)?.soundAttenuationGuid;
      const attenuation = guid ? this.attenuations.get(guid) : undefined;
      if (!attenuation) continue;
      const previous = voice.spatial;
      const next = spatialPlayOptions(attenuation);
      voice.spatial = next;
      if (pannerChanged(previous, next)) this.backend.setVoiceSpatial(voice.voiceId, next);
      // Doppler turned off: back to the voice's own pitch, without waiting for a snapshot.
      if (previous.doppler?.enabled && !next.doppler?.enabled) {
        voice.previousPose = null;
        this.sendVoiceRate(voice, voice.pitch);
      }
    }
    this.refreshVoiceGains();
    this.refreshSpatialVoices(false);
  }

  private clipKey(guid: string, chunkId: string): string {
    const key = audioClipCacheKey(guid, chunkId);
    const revision = this.library.sourceRevisions?.get(guid);
    return revision ? JSON.stringify([key, revision]) : key;
  }

  /** Decode all authored decoded clip choices without starting voices; streamed assets verify availability without PCM decode. */
  async preload(assetGuids: readonly string[], priority: NativePreparationPriority = "preload"): Promise<() => void> {
    const keys: string[] = [];
    const release = () => { for (const key of keys.splice(0)) this.unpinClip(key); };
    try {
      for (const guid of assetGuids) {
        const audio = this.library.audio.get(guid);
        if (!audio) throw new Error(`Audio ${guid} is unavailable.`);
        const payload = normalizeAudioPayload(audio);
        const revision = this.library.sourceRevisions?.get(guid);
        for (const clip of payload.clips) {
          const key = this.clipKey(guid, clip.chunkId);
          if (payload.playbackMode === "streamed") {
            const directUrl = this.resolveStreamUrl?.({
              assetGuid: guid,
              chunkId: clip.chunkId,
              ...(revision ? { revision } : {}),
            })?.trim();
            if (!directUrl) {
              const hadSource = this.sourceBytes.has(key);
              const source = await this.resolveSourceBytes(guid, clip.chunkId, key);
              if (!source?.byteLength) throw new Error(`Audio ${guid}, chunk ${clip.chunkId}: source bytes are missing.`);
              if (this.loadSourceBytes && !hadSource) this.sourceBytes.delete(key);
            }
            if (key !== this.clipKey(guid, clip.chunkId) || !this.library.audio.has(guid))
              throw new Error(`Audio ${guid} changed during preload; retry the request.`);
            if (this.disposed) throw new Error("Audio preparation was disposed.");
            continue;
          }
          const source = await this.resolveSourceBytes(guid, clip.chunkId, key);
          if (!source?.byteLength) throw new Error(`Audio ${guid}, chunk ${clip.chunkId}: source bytes are missing.`);
          await this.ensureDecoded(key, source, priority);
          if (key !== this.clipKey(guid, clip.chunkId) || !this.library.audio.has(guid))
            throw new Error(`Audio ${guid} changed during preload; retry the request.`);
          if (this.disposed) throw new Error("Audio preparation was disposed.");
          this.cache.pin(key);
          keys.push(key);
        }
      }
      return release;
    } catch (error) { release(); throw error; }
  }

  private ensureDecoded(cacheKey: string, source: Uint8Array, priority: NativePreparationPriority = "gameplay"): Promise<Uint8Array> {
    const cached = this.cache.get(cacheKey);
    if (cached) return Promise.resolve(cached);
    const pending = this.decodedLoads.get(cacheKey);
    if (pending) return pending;
    const estimate = this.backend.estimateDecodedBytes(source);
    let reservation: ReturnType<AudioBufferCache["reserveDecode"]> | undefined;
    const decode = async () => {
      if (this.disposed) throw new Error("Audio preparation was disposed.");
      reservation = this.cache.reserveDecode(estimate);
      this.publishStats();
      return this.backend.decode(cacheKey, source);
    };
    // The PCM budget (`reserveDecode`) decides whether a clip is too large; one that fits it but not the shared queue's
    // smaller budget takes all of the queue's and decodes alone.
    const loading = Promise.resolve().then(() => this.preparation
      ? this.preparation.schedule({ label: `Audio ${cacheKey}`,
        temporaryBytes: Math.min(estimate + source.byteLength, this.preparation.snapshot().byteCeiling),
        signal: this.decodeController.signal, priority }, decode) : decode()).then((result) => {
      if (this.disposed) { this.backend.disposeBuffer(cacheKey); throw new Error("Audio preparation was disposed."); }
      if (this.retiredClipKeys.has(cacheKey)) {
        this.backend.disposeBuffer(cacheKey);
        this.retiredClipKeys.delete(cacheKey);
        throw new Error("Audio source changed during decoding; retry the request.");
      }
      try { reservation!.resize(result.pcmBytes); }
      catch (error) { this.backend.disposeBuffer(cacheKey); throw error; }
      reservation!.release();
      this.cache.put(cacheKey, source, result.pcmBytes);
      return source;
    }).finally(() => {
      reservation?.release();
      if (this.decodedLoads.get(cacheKey) === loading) this.decodedLoads.delete(cacheKey);
      this.publishStats();
    });
    this.decodedLoads.set(cacheKey, loading);
    return loading;
  }

  private unpinClip(key: string): void {
    this.cache.unpin(key);
    if (this.retiredClipKeys.has(key)) this.cache.removeUnreferenced(key);
  }

  setSourceBytes(assetGuid: string, bytes: Uint8Array): void {
    this.sourceBytes.set(this.library.sourceRevisions?.has(assetGuid)
      ? this.clipKey(assetGuid, AUDIO_DEFAULT_SOURCE_CHUNK) : assetGuid, bytes);
  }

  setReverbField(bytes: Uint8Array | null | undefined): void {
    this.bakedReverb = bytes ? decodeAudioReverbChunk(bytes) : null;
    this.applyReverbField();
  }

  private applyReverbField(): void {
    this.reverbField = this.bakedReverb && this.twoDScene ? flattenAudioReverbField(this.bakedReverb) : this.bakedReverb;
    this.refreshReverbWet();
    this.refreshSpatialVoices(false);
  }

  /**
   * Whether the Scene that plays is a 2D one, where Z-Order only says what is drawn in front: distance, side, Doppler,
   * walls and reverb then count X and Y alone, the listener's too. Sounds that play on hear the new Scene's way.
   */
  setTwoDScene(twoD: boolean): void {
    if (this.twoDScene === twoD) return;
    this.twoDScene = twoD;
    if (twoD) this.listener = { ...this.listener, z: 0 };
    // A change of depth between the two is no movement.
    for (const voice of this.voices.values()) voice.previousPose = null;
    this.applyReverbField();
  }

  /** `pose` as the Scene hears it. In a 2D Scene the result holds until the next call. */
  private heard(pose: AudioPose): AudioPose {
    return this.twoDScene ? Object.assign(copyPose(pose, this.flatPose), { z: 0 }) : pose;
  }

  private distance(a: AudioPose, b: AudioPose): number {
    return Math.hypot(a.x - b.x, a.y - b.y, this.twoDScene ? 0 : a.z - b.z);
  }

  setProjectAudioSettings(settings: {
    occlusionEnabled?: boolean;
    reverbWetScale?: number;
    reverbDecayScale?: number;
    reverbDampingScale?: number;
  }): void {
    if (settings.occlusionEnabled !== undefined) {
      this.projectAudio.occlusionEnabled = settings.occlusionEnabled === true;
    }
    if (settings.reverbWetScale !== undefined) {
      this.projectAudio.reverbWetScale = clampAudioScale(settings.reverbWetScale);
    }
    if (settings.reverbDecayScale !== undefined) {
      this.projectAudio.reverbDecayScale = clampAudioScale(
        settings.reverbDecayScale,
      );
    }
    if (settings.reverbDampingScale !== undefined) {
      this.projectAudio.reverbDampingScale = clampAudioScale(
        settings.reverbDampingScale,
      );
    }
    this.refreshSpatialVoices(false);
    this.refreshReverbWet();
  }

  noteActorSlot(actorGuid: string, slotId: number): void {
    this.actorSlots.set(actorGuid, slotId);
  }

  /** Despawn: a voice outliving its emitter must not follow the slot's next owner. */
  forgetActorSlot(actorGuid: string, slotId: number): void {
    if (this.actorSlots.get(actorGuid) !== slotId) return;
    for (const voice of this.voices.values()) {
      if (voice.emitterActorGuid !== actorGuid || !voice.spatial || voice.fixedPose) continue;
      const place = this.voiceEmitterPose(voice);
      if (place) voice.fixedPose = { ...place };
    }
    for (const plays of this.pendingPlays.values()) for (const command of plays) if (command.emitterActorGuid?.trim() === actorGuid) this.keepPlace(command, slotId);
    this.actorSlots.delete(actorGuid);
  }

  /** A play that still waits loses its emitter: its sound starts where that had it. */
  private keepPlace(command: PlaySoundCommand, slotId: number): void {
    const bone = command.emitterBone ? this.bonePoseSource?.(slotId, command.emitterBone) : undefined;
    if (!bone && command.emitterWorld) {
      this.departed.set(command, { ...command.emitterWorld });
      return;
    }
    const sent = finiteOffset(command.emitterPlace);
    const emitter = bone ?? (sent && this.acceptedAt.get(command) === this.snapshotsApplied ? sent : this.emitterPoseSource?.(slotId) ?? sent);
    if (!emitter) return;
    const moved = this.queue.find((waiting) => waiting.type === "setVoiceOffset" && waiting.voiceId === command.voiceId);
    const offset = command.emitterWorld ? offsetFrom(emitter, command.emitterWorld)
      : finiteOffset((moved?.type === "setVoiceOffset" && moved.offset) || command.emitterOffset);
    this.departed.set(command, offset ? offsetPlace(emitter, offset, { x: 0, y: 0, z: 0 }) : { ...emitter });
  }

  handleCommand(command: CommandMessage): void {
    if (command.type === "stopSound") {
      this.preparingVoices.get(command.voiceId)?.abort(new Error("Audio voice stopped during loading."));
      for (const waiting of this.pendingPlays.get(command.voiceId) ?? []) this.stoppedPlays.add(waiting);
    }
    if (this.disposed) return;
    if (command.type === "setShowAudioDebug") {
      this.setShowAudioDebug(command.enabled);
      return;
    }
    if (!isAudioCommand(command)) return;
    const named = command.type === "playSound" ? command.voiceId?.trim() : "";
    if (command.type === "playSound") this.acceptedAt.set(command, this.snapshotsApplied);
    if (named && command.type === "playSound") this.pendingPlays.set(named, [...(this.pendingPlays.get(named) ?? []), command]);
    if (!this.unlocked) {
      // Until the gesture every sound is a waiting play: a setting or a stop of one that was dropped acts on nothing.
      const voice = changedVoice(command);
      if (voice !== null && !this.queue.some((waiting) => waiting.type === "playSound" && waiting.voiceId?.trim() === voice)) return;
      if (command.type === "stopSound" && voice !== null) {
        // Stopped before it could start: it never does, and leaves its place to another.
        this.queue = this.queue.filter((waiting) => changedVoice(waiting) !== voice && (waiting.type !== "playSound" || waiting.voiceId?.trim() !== voice));
        this.pendingPlays.delete(voice);
        this.publishStats();
        return;
      }
      // Only the latest value counts: a fade's would push the play it belongs to out of the queue.
      const superseded = this.queue.findIndex((waiting) => supersedesQueued(command, waiting));
      if (superseded >= 0) this.queue.splice(superseded, 1);
      this.queue.push(command);
      if (this.queue.length > AUDIO_PRE_UNLOCK_QUEUE_CAP) {
        const [discarded] = this.queue.splice(this.leastAudibleQueued(), 1);
        if (discarded?.type === "playSound") {
          // With what waits to be done to it, which would push others out.
          const dropped = discarded.voiceId?.trim();
          if (dropped) this.queue = this.queue.filter((waiting) => changedVoice(waiting) !== dropped);
          this.settlePlay(discarded, this.generation);
        }
      }
      this.publishStats();
      return;
    }
    this.enqueue(command);
  }

  private enqueue(command: QueuedCommand): void {
    const { generation } = this;
    this.work = this.work.catch(() => undefined).then(() => this.dispatch(command, generation));
  }

  /**
   * Where the queue's least important play is; its oldest entry without one. A one-shot goes before any loop, however
   * quiet, as its moment is over by the time the player acts and music's is not, and otherwise as the voice cap cuts.
   */
  private leastAudibleQueued(): number {
    let index = 0, victim: VoiceRank | null = null;
    this.queue.forEach((command, at) => {
      if (command.type !== "playSound") return;
      const rank = this.rankOf(command);
      if (victim && (rank.loop !== victim.loop ? rank.loop : !cutsBefore(rank, victim))) return;
      victim = rank;
      index = at;
    });
    return index;
  }

  /** A waiting play as the voice cap would rank it, but for its distance, which nothing has placed yet. */
  private rankOf(command: PlaySoundCommand): VoiceRank {
    const audio = normalizeAudioPayload(this.library.audio.get(command.assetGuid) ?? createDefaultAudioPayload());
    const attenuation = audio.soundAttenuationGuid && command.nonSpatial !== true ? this.attenuations.get(audio.soundAttenuationGuid) : undefined;
    const placed = finitePose(command.location) !== null || (!!command.emitterActorGuid?.trim() && command.unplaced !== true);
    return {
      spatial: attenuation && placed ? spatialPlayOptions(attenuation) : null,
      gain: this.playbackOf(audio, command.volume).gain, attenuation: 1, loop: command.loop === true || audio.loop === true,
    };
  }

  private playbackOf(audio: AudioPayload, volume: number): ReturnType<typeof resolveAudioPlayback> {
    return resolveAudioPlayback({
      audio,
      playCallVolume: volume,
      mixer: this.library.mixerGuid ? (this.library.mixers.get(this.library.mixerGuid) ?? null) : null,
      channels: this.library.channels,
      sessionChannelVolumes: this.sessionChannelVolumes,
      sessionGlobalVolume: this.sessionGlobalVolume,
    });
  }

  setShowAudioDebug(enabled: boolean): void {
    this.showAudioDebug = enabled === true;
    this.publishStats();
  }

  setPaused(paused: boolean): void {
    this.lifecycle.setPaused(paused);
  }

  setAudioBudget(bytes: number, enabled: boolean): void {
    this.cache.setByteCeiling(bytes);
    this.cache.setBudgetEnabled(enabled);
  }

  setMaxVoices(maxVoices: number): void {
    if (!Number.isFinite(maxVoices)) return;
    this.maxVoices = Math.max(1, Math.round(maxVoices));
    this.stealToCap();
  }

  private releaseEvictedClip(cacheKey: string): void {
    this.backend.disposeBuffer(cacheKey);
    this.sourceBytes.delete(cacheKey);
    this.retiredClipKeys.delete(cacheKey);
  }

  private stealToCap(): void {
    while (this.voices.size > this.maxVoices) {
      const victim = this.leastAudibleVoice();
      if (!victim) break;
      this.stealVoice(victim.voiceId);
    }
  }

  /**
   * The voice the voice cap cuts first. Every spatial voice goes before any non-spatial one (music, UI and other 2D
   * sound are kept); within each group the lowest gain × distance gain (the attenuation playback applies at the
   * current listener) goes first, then a one-shot before a looping voice (a stolen loop never comes back), then the
   * oldest (the voices map is in start order, so the newest, an incoming voice included, wins a full tie).
   */
  private leastAudibleVoice(): LiveVoice | null {
    let victim: LiveVoice | null = null;
    for (const voice of this.voices.values()) {
      if (!victim || cutsBefore(voice, victim)) victim = voice;
    }
    return victim;
  }

  /** Wait until in-flight play/stop work, and every streamed start it began, has settled (tests). */
  async flush(): Promise<void> {
    for (;;) {
      await this.work;
      const starts = [...this.pendingStarts.values()].map((start) => start.settled);
      if (starts.length === 0) return;
      await Promise.all(starts);
    }
  }

  async unlockAsync(): Promise<void> {
    if (this.disposed) return;
    this.lifecycle.resumeFromGesture();
    if (this.unlocked) {
      // Inside the gesture: the backend retries the starts the browser refused.
      this.backend.resumeFromGesture();
      return;
    }
    if (this.unlocking) return this.unlocking;
    this.unlocking = this.backend.unlockAsync().then(async () => {
      if (this.disposed) return;
      this.unlocked = true;
      const pending = this.queue;
      this.queue = [];
      this.publishStats();
      for (const command of pending) this.enqueue(command);
      await this.work;
    });
    try {
      await this.unlocking;
    } finally {
      this.unlocking = null;
    }
  }

  private applyListener(given: AudioPose): void {
    const pose = this.twoDScene ? { ...given, z: 0 } : given;
    this.listener = pose;
    this.listenerKnown = true;
    if (this.sentListener && samePose(this.sentListener, pose)) return;
    const landed = this.backend.setListenerPose(pose);
    this.sentListener = landed ? copyPose(pose, this.sentListener ?? this.sentListenerStore) : null;
  }

  /**
   * Where a voice's panner goes. In a 2D Scene it stands before the listener by the voice's Inner Radius, a metre at
   * least: a sound is near the middle within it, moves to the side past it, and never jumps from ear to ear as it passes.
   */
  private pannerPose(voice: LiveVoice, pose: AudioPose): AudioPose {
    if (!this.twoDScene) return { ...pose };
    const panner = { ...pose, z: Math.max(voice.spatial?.innerRadius ?? 0, UNITS_PER_METRE) };
    return voice.spatial?.cone ? this.aimedFlat(panner) : panner;
  }

  /**
   * `panner`, which stands before the listener, turned so that the angle its Cone is judged by is the one on X and Y
   * between where the sound points and the listener. A sound that points along Z, as a Sprite does as it stands, or is
   * where the listener is, has none: it is heard as from in front of it.
   */
  private aimedFlat(panner: AudioPose): AudioPose {
    const { qx = 0, qy = 0, qz = 0, qw = 1 } = panner;
    const facing = { x: 2 * (qx * qz + qw * qy), y: 2 * (qy * qz - qw * qx) };
    const to = { x: this.listener.x - panner.x, y: this.listener.y - panner.y, z: -panner.z };
    const aimed = Math.hypot(facing.x, facing.y), away = Math.hypot(to.x, to.y);
    const angle = aimed < LEAST_AIM || away < LEAST_DISTANCE ? 0
      : Math.acos(Math.min(1, Math.max(-1, (facing.x * to.x + facing.y * to.y) / (aimed * away))));
    // Any direction at that angle from the listener does: the one in the plane of the listener's direction and up.
    const distance = Math.hypot(to.x, to.y, to.z), flat = Math.hypot(to.x, to.z);
    const ahead = { x: to.x / distance, y: to.y / distance, z: to.z / distance };
    const up = { x: -ahead.y * to.x / flat, y: flat / distance, z: -ahead.y * to.z / flat };
    const aim = { x: ahead.x * Math.cos(angle) + up.x * Math.sin(angle), y: ahead.y * Math.cos(angle) + up.y * Math.sin(angle), z: ahead.z * Math.cos(angle) + up.z * Math.sin(angle) };
    // The turn that takes forward (+Z) there; half a turn about Y for straight back.
    const length = Math.hypot(aim.x, aim.y, 1 + aim.z);
    if (length < 1e-6) return Object.assign(panner, { qx: 0, qy: 1, qz: 0, qw: 0 });
    return Object.assign(panner, { qx: -aim.y / length, qy: aim.x / length, qz: 0, qw: (1 + aim.z) / length });
  }

  private sendVoicePose(voice: LiveVoice, heard: AudioPose): void {
    const pose = this.twoDScene ? this.pannerPose(voice, heard) : heard;
    if (voice.sentPose && samePose(voice.sentPose, pose)) return;
    voice.sentPose = this.backend.setVoicePose(voice.voiceId, pose) ? copyPose(pose, voice.sentPose) : null;
  }

  private sendVoiceMuffle(voice: LiveVoice, factor: number): void {
    if (voice.sentMuffle === factor) return;
    voice.sentMuffle = this.backend.setVoiceMuffle(voice.voiceId, factor) ? factor : null;
  }

  private sendVoiceRate(voice: LiveVoice, rate: number): void {
    if (voice.sentRate === rate) return;
    voice.sentRate = this.backend.setVoicePlaybackRate(voice.voiceId, rate) ? rate : null;
  }

  /** Records and sends a spatial voice's distance gain for `position`, where its panner is. */
  private sendVoiceAttenuation(voice: LiveVoice, spatial: AudioSpatialPlayOptions, position: AudioPose): void {
    const gain = this.distanceGain(spatial, position);
    voice.attenuation = gain;
    if (voice.sentAttenuation === gain) return;
    voice.sentAttenuation = this.backend.setVoiceAttenuation(voice.voiceId, gain) ? gain : null;
  }

  /**
   * `computeAttenuationGain` from `position` to the listener: the one distance falloff playback has. Silent until a
   * listener pose has arrived.
   */
  private distanceGain(spatial: AudioSpatialPlayOptions, position: AudioPose): number {
    if (!this.listenerKnown) return 0;
    return computeAttenuationGain(this.distance(position, this.listener), spatial);
  }

  /** Whether a listener pose has arrived; until one has, spatial voices are silent. */
  hasListener(): boolean {
    return this.listenerKnown;
  }

  syncListener(pose: AudioPose): void {
    this.applyListener(pose);
    if (this.hasSpatialVoices()) this.refreshSpatialVoices(false);
    this.refreshReverbWet();
  }

  /**
   * Fill `out` with the slot ids that live spatial voices emit from. The host
   * poses just these actors each snapshot; a snapshot lists every actor, but
   * only emitters are read.
   */
  collectEmitterSlots(out: Set<number>): Set<number> {
    out.clear();
    for (const voice of this.voices.values()) {
      if (!voice.spatial || voice.fixedPose || voice.emitterActorGuid === null) continue;
      const slotId = this.actorSlots.get(voice.emitterActorGuid);
      if (slotId !== undefined) out.add(slotId);
    }
    return out;
  }

  /**
   * Where a voice that starts on a not-yet-posed emitter finds its pose:
   * `source(slotId)` is the host's current pose for the slot, or undefined when
   * no snapshot lists it. The returned object may be reused by the next call.
   */
  setEmitterPoseSource(source: ((slotId: number) => AudioPose | undefined) | null): void {
    this.emitterPoseSource = source;
  }

  /**
   * Where a bone or socket of a slot's model is: `source(slotId, bone)`, undefined while that model has none of that
   * name. The returned object may be reused by the next call.
   */
  setBonePoseSource(source: ((slotId: number, bone: string) => AudioPose | undefined) | null): void {
    this.bonePoseSource = source;
  }

  /**
   * Apply one admitted snapshot's emitter poses; `actors` need list only the
   * slots from {@link collectEmitterSlots}. Pass the frame's `listener` to
   * move it in the same refresh, so each voice is placed once per snapshot:
   * Doppler still follows the listener the previous snapshot left, while
   * distance, muffle and reverb follow the incoming one. Omit it while game
   * time is paused: the snapshot applies and the listener holds still.
   */
  syncSnapshot(
    actors: ReadonlyArray<{ slotId: number; position: AudioPose }>,
    listener: AudioPose | null = null,
  ): void {
    this.snapshotsApplied++;
    this.slotPoses.clear();
    for (const actor of actors) {
      this.slotPoses.set(actor.slotId, actor.position);
    }
    const previousListener = this.listener;
    if (listener) this.applyListener(listener);
    if (this.hasSpatialVoices()) {
      // The refresh publishes stats last, so it carries the new wet level.
      if (listener) this.refreshReverbWet(false);
      this.refreshSpatialVoices(true, previousListener);
    } else if (listener) {
      this.refreshReverbWet();
    }
  }

  hasSpatialVoices(): boolean {
    for (const voice of this.voices.values()) {
      if (voice.spatial) return true;
    }
    return false;
  }

  stats(): AudioStats {
    return { ...audioStats };
  }

  /**
   * Another Scene became active: the last one's reverb goes. The volumes scripts set last until the game ends. The game
   * stopped each sound whose owner left with the Scene, playing, loading or waiting; the others play on.
   */
  startScene(): void {
    this.lastSnapshotAt = null;
    this.lastGain = null;
    this.lastDistance = null;
    this.wet = 0;
    this.backend.setReverbWet(0);
    this.refreshVoiceGains();
    this.publishStats();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.decodeController.abort(new Error("Audio session was disposed."));
    for (const controller of this.preparingVoices.values()) controller.abort(new Error("Audio session was disposed."));
    this.preparingVoices.clear();
    this.generation++;
    this.lifecycle.dispose();
    for (const voiceId of [...this.voices.keys()]) {
      this.stopVoice(voiceId);
    }
    for (const entry of this.streamedUrls.values()) {
      try {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(entry.url);
        }
      } catch {
        /* keep tearing down */
      }
    }
    this.streamedUrls.clear();
    this.queue = [];
    this.sourceBytes.clear();
    this.sourceLoads.clear();
    this.decodedLoads.clear();
    this.retiredClipKeys.clear();
    this.library = emptyLibrary();
    this.reverbField = this.bakedReverb = null;
    this.sessionChannelVolumes.clear();
    this.actorSlots.clear();
    this.slotPoses.clear();
    this.emitterPoseSource = null;
    this.bonePoseSource = null;
    this.backend.dispose();
    this.sentListener = null;
    this.listenerKnown = false;
    this.attenuations = new Map();
    this.sentReverb.landed = false;
    this.cache.flushUnreferenced();
    this.cache.removeEvictListener(this.evictListener);
    if (this.ownedCache) this.cache.dispose();
    this.unlocked = false;
    this.lastGain = null;
    this.lastDistance = null;
    this.wet = 0;
    this.lastSnapshotAt = null;
    this.showAudioDebug = false;
    this.publishStats();
  }

  /** An asset as a message names it (`assetMessageLabel`). */
  private label(kind: string, guid: string | null | undefined, fallback: string): string {
    return assetMessageLabel(kind, guid, this.assetName, fallback);
  }

  private isCurrent(generation: number): boolean {
    return !this.disposed && generation === this.generation;
  }

  private async dispatch(command: QueuedCommand, generation: number): Promise<void> {
    if (!this.isCurrent(generation)) return;
    if (command.type === "setChannelVolume") {
      const mixer = this.activeMixer();
      if (!mixer) {
        this.onDiagnostic?.({
          code: "audio.no_mixer",
          message: "Set Channel Volume did nothing: no Audio Mixer is chosen. Choose one in Project Settings > Audio.",
        });
        return;
      }
      const known = mixer.channels.some(
        (entry) => entry.channelGuid === command.channelGuid,
      );
      if (!known) {
        this.onDiagnostic?.({
          code: "audio.unknown_channel",
          message: `Set Channel Volume did nothing: ${this.label("Audio Channel", command.channelGuid, "the Audio Channel")} is not on the chosen Audio Mixer. Add it to the Audio Mixer, or set another channel.`,
          assetGuid: command.channelGuid,
        });
        return;
      }
      this.sessionChannelVolumes.set(
        command.channelGuid,
        clampAudioGain(command.volume),
      );
      this.refreshVoiceGains();
      return;
    }
    if (command.type === "setGlobalVolume") {
      if (!this.activeMixer()) {
        this.onDiagnostic?.({
          code: "audio.no_mixer",
          message: "Set Global Volume did nothing: no Audio Mixer is chosen. Choose one in Project Settings > Audio.",
        });
        return;
      }
      this.sessionGlobalVolume = command.volume === null ? null : clampAudioGain(command.volume);
      this.refreshVoiceGains();
      return;
    }
    if (command.type === "stopSound") {
      this.stopVoice(command.voiceId);
      return;
    }
    if (command.type === "setVoicePaused") {
      // Queued behind the voice's playSound, so a voice that is still loading is held as it starts.
      this.backend.setVoicePaused(command.voiceId, command.paused);
      return;
    }
    if (command.type === "setVoiceGain") {
      const voice = this.voices.get(command.voiceId);
      if (!voice) return;
      voice.playCallVolume = clampAudioGain(command.volume);
      this.refreshVoiceGains();
      return;
    }
    if (command.type === "setVoicePitch") {
      const voice = this.voices.get(command.voiceId);
      if (!voice) return;
      voice.pitch = voice.assetPitch * clampPitchMultiplier(command.pitch);
      // A Doppler voice takes the new pitch with its next snapshot's rate.
      this.sendVoiceRate(voice, voice.pitch);
      return;
    }
    if (command.type === "setVoiceOffset") {
      const voice = this.voices.get(command.voiceId);
      if (!voice) return;
      // Let go of its emitter, it stays in the world where that and the last offset had it.
      if (command.offset === null) {
        const place = this.voiceEmitterPose(voice);
        if (place) voice.fixedPose = { ...place };
        else voice.emitterActorGuid = null;
      } else voice.offset = finiteOffset(command.offset);
      return;
    }
    let ticket: StartTicket | void = undefined;
    try {
      if (!this.stoppedPlays.has(command)) ticket = await this.play(command, generation);
    } finally {
      if (!ticket) this.settlePlay(command, generation);
    }
    // A streamed start settles off the chain: the play settles when its start does.
    if (ticket) void ticket.settled.then(() => this.settlePlay(command, generation));
  }

  /**
   * A named voice's play has settled. When no later play of that voice waits and it is not
   * playing (its source was missing or failed, or it was stopped while it loaded), its owner is
   * told it dropped, so nothing keeps treating it as playing.
   */
  private settlePlay(command: PlaySoundCommand, generation: number): void {
    const voiceId = command.voiceId?.trim();
    if (!voiceId || !this.isCurrent(generation)) return;
    const pending = this.pendingPlays.get(voiceId)?.filter((waiting) => waiting !== command) ?? [];
    if (pending.length > 0) {
      this.pendingPlays.set(voiceId, pending);
      return;
    }
    this.pendingPlays.delete(voiceId);
    if (!this.voices.has(voiceId)) this.onVoiceEnded?.(voiceId, true);
  }

  private async resolveSourceBytes(
    assetGuid: string,
    chunkId: string,
    cacheKey: string,
  ): Promise<Uint8Array | null> {
    const revision = this.library.sourceRevisions?.get(assetGuid);
    const cached =
      this.sourceBytes.get(cacheKey) ??
      (chunkId === AUDIO_DEFAULT_SOURCE_CHUNK && !revision ? this.sourceBytes.get(assetGuid) : undefined) ??
      this.cache.get(cacheKey) ??
      (chunkId === AUDIO_DEFAULT_SOURCE_CHUNK && !revision ? this.cache.get(assetGuid) : undefined);
    if (cached && cached.byteLength > 0) return cached;
    if (!this.loadSourceBytes) return cached ?? null;
    const inflight = this.sourceLoads.get(cacheKey);
    if (inflight) return inflight;
    const load = this.loadSourceBytes({ assetGuid, chunkId, ...(revision ? { revision } : {}) })
      .then((bytes) => {
        if (this.disposed) return null;
        if (this.clipKey(assetGuid, chunkId) !== cacheKey || this.retiredClipKeys.has(cacheKey))
          throw new Error(`Audio ${assetGuid} changed during its source read; retry the request.`);
        if (!bytes || bytes.byteLength === 0) return null;
        this.setSourceBytes(cacheKey, bytes);
        return bytes;
      })
      .finally(() => {
        this.sourceLoads.delete(cacheKey);
      });
    this.sourceLoads.set(cacheKey, load);
    return load;
  }

  private async play(
    command: PlaySoundCommand,
    generation: number,
  ): Promise<StartTicket | void> {
    if (!this.prepareAsset) return this.playPrepared(command, generation);
    const voiceId = command.voiceId?.trim() || `voice-${++this.voiceSeq}`;
    const controller = new AbortController();
    this.preparingVoices.get(voiceId)?.abort(new Error("Audio voice replaced during loading."));
    this.preparingVoices.set(voiceId, controller);
    const owned = { transferred: false, release: undefined as (() => void) | undefined, signal: controller.signal };
    let abort!: () => void;
    try {
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(controller.signal.reason);
        controller.signal.addEventListener("abort", abort, { once: true });
      });
      const acquire = this.prepareAsset(command.assetGuid, { consumer: command.emitterActorGuid ?? `Audio voice ${voiceId}`, signal: controller.signal }).then((release) => {
        if (controller.signal.aborted || !this.isCurrent(generation)) { release(); throw new Error("Audio source preparation was cancelled."); }
        owned.release = release;
      });
      await Promise.race([acquire, cancelled]);
      controller.signal.throwIfAborted();
      return await this.playPrepared({ ...command, voiceId }, generation, owned);
    } catch (error) {
      if (!controller.signal.aborted && this.isCurrent(generation)) this.onDiagnostic?.({
        code: "audio.load_failed", assetGuid: command.assetGuid,
        message: `${this.label("Audio", command.assetGuid, "An Audio asset")} could not load${reasonSuffix(error)}. Reimport it.`,
      });
    } finally {
      controller.signal.removeEventListener("abort", abort);
      if (this.preparingVoices.get(voiceId) === controller) this.preparingVoices.delete(voiceId);
      if (!owned.transferred) owned.release?.();
    }
  }

  private async playPrepared(
    command: PlaySoundCommand, generation: number,
    sourceOwner?: { transferred: boolean; release?: () => void; signal?: AbortSignal },
  ): Promise<StartTicket | void> {
    const assetGuid = command.assetGuid;
    const audio =
      this.library.audio.get(assetGuid) ?? createDefaultAudioPayload();
    const payload = normalizeAudioPayload(audio);
    const resolved = this.playbackOf(payload, command.volume);
    // The runtime's seeded draws make the choice reproducible.
    const clip = pickWeightedAudioClip(payload.clips, drawOr(command.clipRoll, this.random));
    const assetPitch = resolveAudioPitch(payload, drawOr(command.pitchRoll, this.random));
    const pitch = assetPitch * clampPitchMultiplier(command.pitch ?? 1);
    const fixedPose = finitePose(command.location) ?? this.departed.get(command) ?? null;
    const cacheKey = this.clipKey(assetGuid, clip.chunkId);
    const streamed = resolved.playbackMode === "streamed";
    let decoded: Uint8Array = EMPTY_AUDIO_BYTES;
    let streamSourceUrl: string | undefined;
    let streamMimeType: string | undefined;
    let streamedUrlKey: string | null = null;

    if (streamed) {
      const revision = this.library.sourceRevisions?.get(assetGuid);
      const directUrl = this.resolveStreamUrl?.({
        assetGuid,
        chunkId: clip.chunkId,
        ...(revision ? { revision } : {}),
      })?.trim();
      if (directUrl) {
        streamSourceUrl = directUrl;
      } else {
        const existingUrl = this.streamedUrls.get(cacheKey);
        if (existingUrl) {
          existingUrl.refs += 1;
          streamSourceUrl = existingUrl.url;
          streamMimeType = existingUrl.mimeType;
          streamedUrlKey = cacheKey;
        } else {
          const source = await this.resolveSourceBytes(assetGuid, clip.chunkId, cacheKey);
          if (!this.isCurrent(generation) || sourceOwner?.signal?.aborted || cacheKey !== this.clipKey(assetGuid, clip.chunkId) || this.retiredClipKeys.has(cacheKey)) return;
          if (!source || source.byteLength === 0) {
            this.onDiagnostic?.({
              code: "audio.missing_source",
              message: `${this.label("Audio", assetGuid, "An Audio asset")} has no sound data, so it did not play. Reimport it.`,
              assetGuid,
            });
            return;
          }
          decoded = source;
          streamMimeType = mimeForAudioBytes(source);
          // Pin/acquire the Blob URL before stopping a replaced voice so replaying the same clip reuses it.
          const acquired = this.acquireStreamedUrl(cacheKey, source, streamMimeType);
          streamSourceUrl = acquired.url;
          streamedUrlKey = acquired.urlKey;
        }
      }
    } else {
      const source = await this.resolveSourceBytes(assetGuid, clip.chunkId, cacheKey);
      if (!this.isCurrent(generation) || sourceOwner?.signal?.aborted || cacheKey !== this.clipKey(assetGuid, clip.chunkId) || this.retiredClipKeys.has(cacheKey)) return;
      if (!source || source.byteLength === 0) {
        this.onDiagnostic?.({
          code: "audio.missing_source",
          message: `${this.label("Audio", assetGuid, "An Audio asset")} has no sound data, so it did not play. Reimport it.`,
          assetGuid,
        });
        return;
      }
      let cachedDecoded = this.cache.get(cacheKey);
      if (!cachedDecoded) {
        try {
          cachedDecoded = await this.ensureDecoded(cacheKey, source);
          if (this.disposed) return;
          if (!this.isCurrent(generation)) {
            return;
          }
        } catch (error) {
          if (!this.isCurrent(generation)) return;
          const overBudget = /budget/i.test(String(error));
          this.onDiagnostic?.({
            code: overBudget ? "audio.budget_exceeded" : "audio.decode_failed",
            message: `${this.label("Audio", assetGuid, "An Audio asset")} could not be prepared${reasonSuffix(error)}. ${
              overBudget ? "Play fewer sounds at once, or set long sounds to Streamed." : "Reimport it."}`,
            assetGuid,
          });
          return;
        }
      }
      if (!this.isCurrent(generation) || sourceOwner?.signal?.aborted || cacheKey !== this.clipKey(assetGuid, clip.chunkId) || this.retiredClipKeys.has(cacheKey)) return;
      decoded = cachedDecoded;
      // Transfer the pin before stopping a replaced voice; unpin may evict now.
      this.cache.pin(cacheKey);
    }

    const voiceId = command.voiceId?.trim() || `voice-${++this.voiceSeq}`;
    this.stopVoice(voiceId);
    const attenuation = payload.soundAttenuationGuid && command.nonSpatial !== true
      ? (this.attenuations.get(payload.soundAttenuationGuid) ?? null)
      : null;
    const emitter = command.emitterActorGuid?.trim() || null;
    let spatial: AudioSpatialPlayOptions | null = attenuation ? spatialPlayOptions(attenuation) : null;
    if (attenuation && (!emitter || command.unplaced === true) && !fixedPose) {
      spatial = null;
      this.onDiagnostic?.({
        code: "audio.missing_emitter",
        message: `${this.label("Audio", assetGuid, "An Audio asset")} has a Sound Attenuation but no actor or location to play from, so it plays at full volume everywhere. Play it with Play Sound at Location, or from an actor.`,
        assetGuid,
      });
    }
    const loop = command.loop === true || payload.loop === true;
    const voice: LiveVoice = {
      voiceId,
      assetGuid,
      cacheKey,
      streamed,
      streamedUrlKey,
      releaseSource: sourceOwner?.release,
      playCallVolume: command.volume,
      emitterActorGuid: emitter,
      spatial,
      gain: resolved.gain,
      attenuation: 1,
      pitch,
      assetPitch,
      fixedPose,
      offset: finiteOffset(command.emitterOffset),
      emitterPlace: finiteOffset(command.emitterPlace),
      bone: command.emitterBone?.trim() || null,
      boneWorld: finiteOffset(command.emitterWorld),
      offsetPose: null,
      reverbSend: resolved.environmentReverb,
      muffleThroughWalls: resolved.muffleThroughWalls,
      previousPose: null,
      clipName: clip.name.trim() === "" ? null : clip.name,
      loop,
      sentPose: null,
      sentMuffle: null,
      sentRate: null,
      sentAttenuation: null,
      occlusion: null,
    };
    this.adoptEmitterPose(voice);
    // The voice starts where its first placement puts it and at the distance gain that gives it, never panned from
    // the origin or at full volume for a frame.
    const startPose = spatial ? this.voiceEmitterPose(voice) : undefined;
    if (spatial) voice.attenuation = this.distanceGain(spatial, startPose ?? ORIGIN_POSE);
    const request: AudioPlayRequest = {
      voiceId,
      assetGuid,
      source: decoded,
      playbackMode: resolved.playbackMode,
      ...(streamSourceUrl ? { sourceUrl: streamSourceUrl } : {}),
      ...(streamMimeType ? { mimeType: streamMimeType } : {}),
      cacheKey,
      gain: resolved.gain,
      ...(spatial ? { attenuation: voice.attenuation } : {}),
      loop,
      spatial,
      ...(startPose ? { pose: this.pannerPose(voice, startPose) } : {}),
      reverbSend: resolved.environmentReverb,
      clipChunkId: clip.chunkId,
    };
    this.voices.set(voiceId, voice);
    if (sourceOwner) sourceOwner.transferred = true;
    // Over the cap the least audible voice goes, the incoming one included: dropped before it starts, it releases
    // what it holds, and `settlePlay` reports a named voice as dropped, as for any voice that never starts.
    while (this.voices.size > this.maxVoices) {
      const victim = this.leastAudibleVoice();
      if (!victim) break;
      if (victim === voice) {
        this.stopVoice(voiceId);
        return;
      }
      this.stealVoice(victim.voiceId);
    }
    this.lastGain = resolved.gain;
    // A media element can take long to become playable (or never does): its start must not hold other voices' commands.
    if (streamed) return this.startOffChain(voice, request, generation);
    try {
      await this.backend.play(request);
    } catch {
      if (!this.isCurrent(generation)) return;
      this.failVoice(voice, `${this.label("Audio", voice.assetGuid, "An Audio asset")} could not play; the game continues without it. Reimport it if it fails again.`);
      return;
    }
    this.voiceStarted(voice, request, generation);
  }

  /**
   * Starts a streamed voice without waiting for it. Its start is bounded by `AUDIO_VOICE_START_TIMEOUT_MS`, after
   * which it fails like a play that threw; `stopVoice` (a stop, a replay, the voice cap) cancels it.
   */
  private startOffChain(voice: LiveVoice, request: AudioPlayRequest, generation: number): StartTicket {
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    const start: PendingStart = {
      voice,
      settled,
      settle,
      timer: setTimeout(() => {
        if (this.endPendingStart(voice)) {
          this.failVoice(voice, `${this.label("Audio", voice.assetGuid, "An Audio asset")} did not start within ${AUDIO_VOICE_START_TIMEOUT_MS / 1000} s, so it was dropped; the game continues. Set long sounds to Streamed, or play fewer sounds at once.`);
        }
      }, AUDIO_VOICE_START_TIMEOUT_MS),
    };
    this.pendingStarts.set(voice.voiceId, start);
    this.publishStats();
    this.backend.play(request).then(
      () => { if (this.endPendingStart(voice)) this.voiceStarted(voice, request, generation); },
      () => { if (this.endPendingStart(voice) && this.isCurrent(generation)) this.failVoice(voice, `${this.label("Audio", voice.assetGuid, "An Audio asset")} could not play; the game continues without it. Reimport it if it fails again.`); },
    );
    return { settled };
  }

  /** Ends `voice`'s pending start; whether the voice is still the live one for its id. */
  private endPendingStart(voice: LiveVoice): boolean {
    const start = this.pendingStarts.get(voice.voiceId);
    if (!start || start.voice !== voice) return false;
    clearTimeout(start.timer);
    this.pendingStarts.delete(voice.voiceId);
    start.settle();
    return this.voices.get(voice.voiceId) === voice;
  }

  /** The voice could not start: it is released and reported; its play's settle reports a named voice dropped. */
  private failVoice(voice: LiveVoice, message: string): void {
    if (this.voices.get(voice.voiceId) === voice) this.stopVoice(voice.voiceId);
    this.onDiagnostic?.({ code: "audio.play_failed", message, assetGuid: voice.assetGuid });
  }

  /** The backend's sound for `voice` exists: commands that reached the voice while it started are applied to it. */
  private voiceStarted(voice: LiveVoice, request: AudioPlayRequest, generation: number): void {
    if (!this.isCurrent(generation)) return;
    this.onAssetReady?.(voice.assetGuid);
    // The backend's sound exists from here: whatever an earlier refresh sent under this id is not on it.
    const started = this.voices.get(voice.voiceId);
    if (started === voice) {
      voice.sentPose = null;
      voice.sentMuffle = null;
      voice.sentAttenuation = request.attenuation ?? null;
      voice.sentRate = this.backend.setVoicePlaybackRate(voice.voiceId, voice.pitch) ? voice.pitch : null;
      // Set Sound Volume (or a mixer change) while it started reached no sound.
      if (voice.gain !== request.gain) this.backend.setVoiceGain(voice.voiceId, voice.gain);
    } else if (!started) {
      this.backend.setVoicePlaybackRate(voice.voiceId, voice.pitch);
    }
    this.refreshSpatialVoices(false);
    this.refreshReverbWet();
    this.publishStats();
  }

  /**
   * The browser refused to start an accepted voice (autoplay policy), or has since let it play. A refused voice that
   * no gesture lets play within `AUDIO_VOICE_START_TIMEOUT_MS` is released and reported dropped, never ended.
   */
  private voiceBlocked(voiceId: string, blocked: boolean): void {
    const voice = this.voices.get(voiceId);
    const held = this.blockedVoices.get(voiceId);
    if (!blocked || !voice) {
      if (held) clearTimeout(held.timer);
      this.blockedVoices.delete(voiceId);
      return;
    }
    if (held?.voice === voice) return;
    if (held) clearTimeout(held.timer);
    this.blockedVoices.set(voiceId, {
      voice,
      timer: setTimeout(() => {
        if (this.blockedVoices.get(voiceId)?.voice !== voice) return;
        this.blockedVoices.delete(voiceId);
        // Still starting: its play's settle reports it.
        if (this.endPendingStart(voice)) {
          this.failVoice(voice, `${this.label("Audio", voice.assetGuid, "An Audio asset")} was not allowed to start: sound waits for the player's first tap, click or key press. Play it after the player's first input.`);
          return;
        }
        if (this.voices.get(voiceId) !== voice) return;
        this.failVoice(voice, `${this.label("Audio", voice.assetGuid, "An Audio asset")} was not allowed to start: sound waits for the player's first tap, click or key press. Play it after the player's first input.`);
        this.onVoiceEnded?.(voiceId, true);
      }, AUDIO_VOICE_START_TIMEOUT_MS),
    });
  }

  private acquireStreamedUrl(
    cacheKey: string,
    source: Uint8Array,
    mimeType: string,
  ): { url?: string; urlKey: string | null } {
    const existing = this.streamedUrls.get(cacheKey);
    if (existing) {
      existing.refs += 1;
      return { url: existing.url, urlKey: cacheKey };
    }
    if (
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function" ||
      typeof Blob === "undefined"
    ) {
      return { urlKey: null };
    }
    const url = URL.createObjectURL(new Blob([source.slice()], { type: mimeType }));
    this.streamedUrls.set(cacheKey, { url, mimeType, refs: 1, bytes: source.byteLength });
    if (this.loadSourceBytes) this.sourceBytes.delete(cacheKey);
    return { url, urlKey: cacheKey };
  }

  private releaseStreamedUrl(cacheKey: string): void {
    const entry = this.streamedUrls.get(cacheKey);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    this.streamedUrls.delete(cacheKey);
    try {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(entry.url);
      }
    } catch {
      /* keep tearing down */
    }
    if (this.loadSourceBytes) this.sourceBytes.delete(cacheKey);
  }

  /**
   * Snapshots pose only the emitters of voices already playing, so a voice that
   * starts on any other actor asks the host for that actor's current pose
   * instead of waiting for the next snapshot to place it.
   */
  private adoptEmitterPose(voice: LiveVoice): void {
    if (!voice.spatial || voice.fixedPose || voice.emitterActorGuid === null || !this.emitterPoseSource) return;
    const slotId = this.actorSlots.get(voice.emitterActorGuid);
    if (slotId === undefined || this.slotPoses.has(slotId)) return;
    const pose = this.emitterPoseSource(slotId);
    // Copied: the host's row is scratch that its next sample overwrites.
    if (pose) this.slotPoses.set(slotId, { ...pose });
  }

  /** Stops a voice to make room under the voice cap and tells its owner it dropped. */
  private stealVoice(voiceId: string): void {
    // A voice still starting is reported by its play's settle.
    const starting = this.pendingStarts.has(voiceId);
    this.stopVoice(voiceId);
    if (!starting) this.onVoiceEnded?.(voiceId, true);
  }

  private stopVoice(voiceId: string): void {
    const voice = this.voices.get(voiceId);
    if (!voice) return;
    this.voices.delete(voiceId);
    // A start still settling is cancelled: the backend's stop releases its media element and Blob URL.
    this.endPendingStart(voice);
    const blocked = this.blockedVoices.get(voiceId);
    if (blocked) {
      clearTimeout(blocked.timer);
      this.blockedVoices.delete(voiceId);
    }
    try { this.backend.stop(voiceId); }
    finally {
      if (voice.streamed) {
        if (voice.streamedUrlKey) this.releaseStreamedUrl(voice.streamedUrlKey);
      } else {
        this.unpinClip(voice.cacheKey);
      }
      voice.releaseSource?.();
    }
    this.refreshReverbWet();
    this.publishStats();
  }

  private activeMixer(): AudioMixerPayload | null {
    if (!this.library.mixerGuid) return null;
    return this.library.mixers.get(this.library.mixerGuid) ?? null;
  }

  private refreshVoiceGains(): void {
    for (const voice of this.voices.values()) {
      const audio =
        this.library.audio.get(voice.assetGuid) ?? createDefaultAudioPayload();
      const resolved = resolveAudioPlayback({
        audio: normalizeAudioPayload(audio),
        playCallVolume: voice.playCallVolume,
        mixer: this.activeMixer(),
        channels: this.library.channels,
        sessionChannelVolumes: this.sessionChannelVolumes,
        sessionGlobalVolume: this.sessionGlobalVolume,
      });
      voice.gain = resolved.gain;
      voice.reverbSend = resolved.environmentReverb;
      voice.muffleThroughWalls = resolved.muffleThroughWalls;
      this.backend.setVoiceGain(voice.voiceId, resolved.gain);
      this.lastGain = resolved.gain;
    }
    this.refreshReverbWet();
    this.publishStats();
  }

  /**
   * Place every spatial voice once. Doppler is measured against
   * `dopplerListener`, the listener the previous snapshot left; distance and
   * muffle always use the current one.
   */
  private refreshSpatialVoices(
    fromSnapshot: boolean,
    dopplerListener: AudioPose = this.listener,
  ): void {
    const now = this.now();
    const dt =
      fromSnapshot && this.lastSnapshotAt !== null
        ? Math.max(0, (now - this.lastSnapshotAt) / 1000)
        : 0;
    if (fromSnapshot) this.lastSnapshotAt = now;
    for (const voice of this.voices.values()) {
      if (!voice.spatial) {
        this.sendVoiceMuffle(voice, 0);
        continue;
      }
      const placed = this.voiceEmitterPose(voice);
      if (!placed) {
        this.lastDistance = null;
        this.sendVoiceMuffle(voice, 0);
        // The panner stays where the last pose that landed put it (at the origin before any did).
        this.sendVoiceAttenuation(voice, voice.spatial, voice.sentPose ?? ORIGIN_POSE);
        // A pose-less emitter holds its last position, so it stops shifting
        // pitch, and its next pose must not read as a jump from the stale one.
        if (voice.previousPose) {
          voice.previousPose = null;
          if (voice.spatial.doppler?.enabled) {
            this.sendVoiceRate(voice, voice.pitch);
          }
        }
        continue;
      }
      const pose = this.heard(placed);
      this.sendVoicePose(voice, pose);
      this.refreshVoiceMuffle(voice, pose);
      this.sendVoiceAttenuation(voice, voice.spatial, pose);
      this.lastDistance = this.distance(pose, this.listener);
      const doppler = voice.spatial.doppler;
      // Doppler uses snapshot dt only: a listener-only refresh (dt === 0) must
      // not write playbackRate 1 over the last snapshot's result.
      if (doppler?.enabled && fromSnapshot) {
        const rate = computeDopplerPlaybackRate({
          previousEmitter: voice.previousPose,
          emitter: pose,
          listener: dopplerListener,
          dt,
          factor: doppler.factor,
        });
        this.sendVoiceRate(voice, voice.pitch * rate);
      }
      if (fromSnapshot) {
        const previous = voice.previousPose ??= { x: 0, y: 0, z: 0 };
        previous.x = pose.x; previous.y = pose.y; previous.z = pose.z;
      }
    }
    this.publishStats();
  }

  /**
   * The occlusion factor is a function of the emitter position, the listener position and the occupancy grid (a
   * decoded field is never edited in place), so it is traced again only when one of them differs from the last trace.
   */
  private refreshVoiceMuffle(voice: LiveVoice, pose: AudioPose): void {
    if (
      !this.projectAudio.occlusionEnabled ||
      !voice.muffleThroughWalls ||
      !voice.spatial
    ) {
      this.sendVoiceMuffle(voice, 0);
      return;
    }
    const listener = this.listener;
    const occupancy = this.reverbField?.occupancy;
    let traced = voice.occlusion;
    if (
      !traced || traced.occupancy !== occupancy ||
      traced.ex !== pose.x || traced.ey !== pose.y || traced.ez !== pose.z ||
      traced.lx !== listener.x || traced.ly !== listener.y || traced.lz !== listener.z
    ) {
      traced = voice.occlusion ??= { ex: 0, ey: 0, ez: 0, lx: 0, ly: 0, lz: 0, occupancy: null, factor: 0 };
      traced.ex = pose.x; traced.ey = pose.y; traced.ez = pose.z;
      traced.lx = listener.x; traced.ly = listener.y; traced.lz = listener.z;
      traced.occupancy = occupancy;
      traced.factor = occlusionFactor(pose, listener, occupancy);
    }
    this.sendVoiceMuffle(voice, traced.factor);
  }

  /**
   * The unscaled profile is a function of whether any voice sends to the reverb, the reverb field and the listener
   * position, so it is interpolated again only when one of them changed; the backend is written only when the scaled
   * profile differs from the one it last took.
   */
  private refreshReverbWet(publish = true): void {
    let anySend = false;
    for (const voice of this.voices.values()) {
      if (voice.reverbSend) {
        anySend = true;
        break;
      }
    }
    const listener = this.listener;
    const resolved = this.reverbResolved;
    if (
      !resolved.valid || resolved.anySend !== anySend || resolved.field !== this.reverbField ||
      resolved.x !== listener.x || resolved.y !== listener.y || resolved.z !== listener.z
    ) {
      const profile =
        !anySend || isDryAudioReverbFallback(this.reverbField)
          ? { wet: 0, decay: 0.4, damping: 0.5 }
          : interpolateAudioReverb(listener, this.reverbField?.probes ?? [], this.reverbField?.occupancy);
      resolved.valid = true;
      resolved.anySend = anySend;
      resolved.field = this.reverbField;
      resolved.x = listener.x; resolved.y = listener.y; resolved.z = listener.z;
      resolved.wet = profile.wet; resolved.decay = profile.decay; resolved.damping = profile.damping;
    }
    const wet = scaleReverbAmount(resolved.wet, this.projectAudio.reverbWetScale);
    const decay = scaleReverbAmount(resolved.decay, this.projectAudio.reverbDecayScale);
    const damping = scaleReverbAmount(resolved.damping, this.projectAudio.reverbDampingScale);
    this.wet = wet;
    const sent = this.sentReverb;
    if (!sent.landed || sent.wet !== wet || sent.decay !== decay || sent.damping !== damping) {
      sent.wet = wet; sent.decay = decay; sent.damping = damping;
      sent.landed = this.backend.setReverbProfile({ wet, decay, damping });
    }
    if (publish) this.publishStats();
  }

  private voiceEmitterPose(voice: LiveVoice): AudioPose | undefined {
    if (voice.fixedPose) return voice.fixedPose;
    if (voice.emitterActorGuid === null) return undefined;
    const slotId = this.actorSlots.get(voice.emitterActorGuid);
    const bone = voice.bone !== null && slotId !== undefined ? this.bonePoseSource?.(slotId, voice.bone) : undefined;
    if (voice.boneWorld) {
      if (!bone) return voice.boneWorld;
      voice.offset = offsetFrom(bone, voice.boneWorld);
      voice.boneWorld = null;
    }
    // Its own word is for an actor that no snapshot holds: one just spawned, or gone before the page heard of it.
    const emitter = bone ?? (slotId !== undefined ? this.slotPoses.get(slotId) : undefined) ?? voice.emitterPlace ?? undefined;
    if (!emitter || !voice.offset) return emitter;
    return offsetPlace(emitter, voice.offset, voice.offsetPose ??= { x: 0, y: 0, z: 0 });
  }

  private collectDebugVoices(): AudioDebugVoiceSnapshot[] {
    const snapshots: AudioDebugVoiceSnapshot[] = [];
    for (const voice of this.voices.values()) {
      const spatial = voice.spatial !== null;
      // Where the distance gain is measured from: the emitter, else where its panner last landed.
      const pose = spatial ? (this.voiceEmitterPose(voice) ?? voice.sentPose ?? undefined) : undefined;
      let distance: number | null = null;
      let innerRadius: number | null = null;
      let maxRadius: number | null = null;
      let insideRadius: boolean | null = null;
      let attenuation: number | null = null;
      if (voice.spatial) {
        attenuation = voice.attenuation;
        innerRadius = voice.spatial.innerRadius;
        maxRadius = voice.spatial.maxRadius;
        if (pose && this.listenerKnown) {
          distance = this.distance(pose, this.listener);
          // Within Max Radius the falloff curve applies; beyond it the voice is silent.
          insideRadius = distance <= maxRadius;
        }
      }
      snapshots.push({
        assetGuid: voice.assetGuid,
        name: this.assetName?.(voice.assetGuid)?.trim() || voice.assetGuid,
        clipName: voice.clipName,
        gain: voice.gain,
        pitch: voice.pitch,
        loop: voice.loop,
        spatial,
        distance,
        innerRadius,
        maxRadius,
        insideRadius,
        attenuation,
      });
    }
    return snapshots;
  }

  private publishStats(): void {
    let streamedVoices = 0;
    for (const voice of this.voices.values()) {
      if (voice.streamed) streamedVoices += 1;
    }
    let streamedBytes = streamedVoices * AUDIO_STREAMED_VOICE_ESTIMATE_BYTES;
    for (const entry of this.streamedUrls.values()) {
      streamedBytes += entry.bytes;
    }
    audioStats.unlocked = this.unlocked;
    audioStats.queued = this.queue.length;
    audioStats.voices = this.voices.size;
    audioStats.streamedVoices = streamedVoices;
    audioStats.streamedBytes = streamedBytes;
    audioStats.lastGain = this.lastGain;
    audioStats.lastDistance = this.lastDistance;
    audioStats.wet = this.wet;
    audioStats.accountedBytes = this.cache.accountedBytes() + streamedBytes;
    audioStats.inFlightBytes = this.cache.reservedBytes();
    audioStats.debugVoices = this.showAudioDebug
      ? this.collectDebugVoices()
      : undefined;
  }
}

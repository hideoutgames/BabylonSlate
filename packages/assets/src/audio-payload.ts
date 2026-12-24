import { evaluateCurve, normalizeCurveAssetPayload, UNITS_PER_METRE, type Curve, type CurveKey } from "@haptic/core";
import { concatBytes, readU32LE, writeU32LE } from "./bytes";

/** A16-oriented audio budgets (engineplan §2.6). */
export const AUDIO_OCCUPANCY_GRID_MAX_X = 24;
export const AUDIO_OCCUPANCY_GRID_MAX_Y = 24;
export const AUDIO_OCCUPANCY_GRID_MAX_Z = 16;
/** The reverb bake's voxel edge (2 m). */
export const AUDIO_VOXEL_SIZE = 2 * UNITS_PER_METRE;
/** How many small cells a voxel with a slanted surface is split into along X, Y and Z: 50 × 33 × 50 cm of a 2 m voxel. */
export const AUDIO_FINE_CELLS = [4, 6, 4] as const;
/** The most voxels a chunk holds the small cells of, which keeps the largest grid within the chunk's 64 KiB. */
export const AUDIO_MAX_FINE_VOXELS = 2_800;
export const AUDIO_MAX_PROBES = 32;
export const AUDIO_BAKE_WORKER_TIMEOUT_MS = 8_000;
export const AUDIO_GEOMETRY_COLLECT_SLICE = 8;
export const AUDIO_BAKE_DEBOUNCE_MS = 1_500;
export const AUDIO_SHARED_REVERB_BUSES = 1;
export const AUDIO_REVERB_COMB_COUNT = 4;
export const AUDIO_REVERB_ALLPASS_COUNT = 2;
/** The speed of sound (343 m/s) in world units per second, for doppler. */
export const AUDIO_SPEED_OF_SOUND = 343 * UNITS_PER_METRE;
export const AUDIO_PRE_UNLOCK_QUEUE_CAP = 32;
export const AUDIO_DECODED_PCM_LRU_BYTES = 256 * 1024 * 1024;
export const AUDIO_STREAMED_VOICE_ESTIMATE_BYTES = 256 * 1024;
/** Uncompressed WAV imports default to streamed from this size (about 30 s of 16-bit 44.1 kHz stereo). */
export const AUDIO_AUTO_STREAM_MIN_BYTES_UNCOMPRESSED = 5 * 1024 * 1024;
/** Compressed (MP3, Ogg) imports default to streamed from this size (about 30 s at 128 kbps). */
export const AUDIO_AUTO_STREAM_MIN_BYTES_COMPRESSED = 512 * 1024;
export const AUDIO_MAX_CONCURRENT_VOICES = 32;
/**
 * How long a voice may take to start before it fails (`audio.play_failed`): a streamed source becoming playable, or a
 * start the browser refused waiting for a gesture that lets it play.
 */
export const AUDIO_VOICE_START_TIMEOUT_MS = 10_000;
export const AUDIO_MAX_CLIPS = 8;
export const AUDIO_PITCH_MIN = 0.25;
export const AUDIO_PITCH_MAX = 4;
export const AUDIO_DEFAULT_SOURCE_CHUNK = "source";

export type AudioPlaybackMode = "decoded" | "streamed";

export type AudioDiagnostic = {
  code: string;
  message: string;
  guid?: string;
};

export type AudioClipPayload = {
  chunkId: string;
  name: string;
  weight: number;
};

export type AudioPayload = {
  volume: number;
  audioChannelGuid: string | null;
  soundAttenuationGuid: string | null;
  clips: AudioClipPayload[];
  pitch: number;
  pitchRandom: boolean;
  pitchMin: number;
  pitchMax: number;
  loop: boolean;
  playbackMode: AudioPlaybackMode;
};

export type AudioChannelEffect =
  | { kind: "environmentReverb"; enabled: boolean }
  | { kind: "muffleThroughWalls"; enabled: boolean };

export type AudioChannelPayload = {
  parentChannelGuid: string | null;
  effects: AudioChannelEffect[];
};

export type AudioMixerChannelEntry = {
  channelGuid: string;
  volume: number;
};

export type AudioMixerPayload = {
  globalVolume: number;
  channels: AudioMixerChannelEntry[];
};

/**
 * How a spatial sound fades between Inner Radius and Max Radius: a built-in Float Curve (Natural, Linear, Inverse,
 * Exponential) or Custom, a Float Curve asset (`falloffCurveGuid`).
 */
export const SOUND_ATTENUATION_FALLOFFS = ["natural", "linear", "inverse", "exponential", "custom"] as const;
export type SoundAttenuationFalloff = (typeof SOUND_ATTENUATION_FALLOFFS)[number];
export type BuiltInSoundAttenuationFalloff = Exclude<SoundAttenuationFalloff, "custom">;

export const SOUND_ATTENUATION_FALLOFF_LABELS: Readonly<Record<SoundAttenuationFalloff, string>> = {
  natural: "Natural",
  linear: "Linear",
  inverse: "Inverse",
  exponential: "Exponential",
  custom: "Custom",
};

/** The falloff new Sound Attenuation assets start with, and the one Custom falls back to without its curve. */
export const DEFAULT_SOUND_ATTENUATION_FALLOFF: BuiltInSoundAttenuationFalloff = "natural";

function falloffKey(Time: number, Value: number, slope: number): CurveKey<number> {
  return { Time, Value, Interpolation: "custom", ArriveTangent: slope, LeaveTangent: slope };
}

function falloffCurve(keys: CurveKey<number>[]): Curve<number> {
  return { Keys: keys, Before: "constant", After: "constant" };
}

/**
 * The built-in falloffs as Float Curves over X 0 (Inner Radius) to 1 (Max Radius), Y volume. Each key's tangents are
 * the slope of the shape it samples, so the cubic segments follow it closely:
 * - Natural: (1 − x)³ (1 + 3x). Flat as it leaves Inner Radius and as it lands on Max Radius, so neither edge is heard.
 * - Linear: 1 − x.
 * - Inverse: (1 − x) / (1 + x), the inverse-distance shape normalized to reach 0 at Max Radius.
 * - Exponential: (e^−x − e^−1) / (1 − e^−1), the exponential shape normalized to reach 0 at Max Radius.
 */
export const BUILT_IN_FALLOFF_CURVES: Readonly<Record<BuiltInSoundAttenuationFalloff, Curve<number>>> = {
  natural: falloffCurve([
    falloffKey(0, 1, 0),
    falloffKey(0.25, 0.73828125, -1.6875),
    falloffKey(0.5, 0.3125, -1.5),
    falloffKey(0.75, 0.05078125, -0.5625),
    falloffKey(1, 0, 0),
  ]),
  linear: falloffCurve([
    { Time: 0, Value: 1, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
    { Time: 1, Value: 0, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 },
  ]),
  inverse: falloffCurve([
    falloffKey(0, 1, -2),
    falloffKey(0.25, 0.6, -1.28),
    falloffKey(0.5, 0.333333, -0.888889),
    falloffKey(0.75, 0.142857, -0.653061),
    falloffKey(1, 0, -0.5),
  ]),
  exponential: falloffCurve([
    falloffKey(0, 1, -1.581977),
    falloffKey(0.25, 0.650068, -1.232045),
    falloffKey(0.5, 0.377541, -0.959517),
    falloffKey(0.75, 0.165296, -0.747273),
    falloffKey(1, 0, -0.581977),
  ]),
};

export type SoundAttenuationSpatialisation = "equalPower" | "hrtf";

export type SoundAttenuationCone = {
  innerAngle: number;
  outerAngle: number;
  outerGain: number;
};

export type SoundAttenuationDoppler = {
  enabled: boolean;
  factor: number;
};

export type SoundAttenuationPayload = {
  innerRadius: number;
  maxRadius: number;
  falloff: SoundAttenuationFalloff;
  /** Custom: the Float Curve asset the falloff follows. Kept while another falloff is chosen. */
  falloffCurveGuid: string | null;
  spatialisation: SoundAttenuationSpatialisation;
  cone: SoundAttenuationCone | null;
  doppler: SoundAttenuationDoppler | null;
};

/**
 * A Sound Attenuation as an audio library carries it to playback: its payload and, for Custom, the Float Curve that
 * `falloffCurveGuid` named when the library was built (null when that curve was not found). Resolving the curve when
 * the library is built keeps every library one map of attenuations, whatever host builds it.
 */
export type SoundAttenuationLibraryEntry = SoundAttenuationPayload & { customCurve: Curve<number> | null };

/** A Sound Attenuation ready to play: `curve` is the falloff it follows, a built-in or its Custom curve. */
export type ResolvedSoundAttenuation = SoundAttenuationPayload & { curve: Curve<number> };

export type AudioValidationResult = {
  ok: boolean;
  diagnostics: AudioDiagnostic[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function clampAudioGain(value: unknown, fallback = 1): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

/** A play call's pitch multiplier as voices play it: 0.25 to 4, 1 when not a finite number. */
export function clampPitchMultiplier(value: unknown): number {
  const pitch = Number(value);
  return Number.isFinite(pitch) ? Math.min(4, Math.max(0.25, pitch)) : 1;
}

function nullableGuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function nonNegative(value: unknown, fallback: number): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return n < 0 ? 0 : n;
}

function clampPitch(value: unknown, fallback = 1): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  if (n < AUDIO_PITCH_MIN) return AUDIO_PITCH_MIN;
  if (n > AUDIO_PITCH_MAX) return AUDIO_PITCH_MAX;
  return n;
}

function defaultAudioClip(): AudioClipPayload {
  return { chunkId: AUDIO_DEFAULT_SOURCE_CHUNK, name: "", weight: 1 };
}

function normalizeAudioClip(value: unknown): AudioClipPayload | null {
  const source = asRecord(value);
  const chunkId =
    typeof source.chunkId === "string" ? source.chunkId.trim() : "";
  if (!chunkId) return null;
  const name = typeof source.name === "string" ? source.name : "";
  const weightRaw =
    typeof source.weight === "number" && Number.isFinite(source.weight)
      ? source.weight
      : 1;
  return {
    chunkId,
    name,
    weight: weightRaw < 0 ? 0 : weightRaw,
  };
}

function normalizeAudioClips(value: unknown): AudioClipPayload[] {
  const raw = Array.isArray(value)
    ? value
        .map(normalizeAudioClip)
        .filter((clip): clip is AudioClipPayload => clip !== null)
        .slice(0, AUDIO_MAX_CLIPS)
    : [];
  const clips = raw.length > 0 ? raw : [defaultAudioClip()];
  const total = clips.reduce((sum, clip) => sum + clip.weight, 0);
  if (total > 0) return clips;
  return clips.map((clip) => ({ ...clip, weight: 1 }));
}

export function createDefaultAudioPayload(): AudioPayload {
  return {
    volume: 1,
    audioChannelGuid: null,
    soundAttenuationGuid: null,
    clips: [defaultAudioClip()],
    pitch: 1,
    pitchRandom: false,
    pitchMin: 1,
    pitchMax: 1,
    loop: false,
    playbackMode: "decoded",
  };
}

export function createDefaultAudioChannelPayload(): AudioChannelPayload {
  return {
    parentChannelGuid: null,
    effects: [
      { kind: "environmentReverb", enabled: false },
      { kind: "muffleThroughWalls", enabled: false },
    ],
  };
}

export function createDefaultAudioMixerPayload(): AudioMixerPayload {
  return { globalVolume: 1, channels: [] };
}

export function createDefaultSoundAttenuationPayload(): SoundAttenuationPayload {
  return {
    innerRadius: 10 * UNITS_PER_METRE,
    maxRadius: 250 * UNITS_PER_METRE,
    falloff: DEFAULT_SOUND_ATTENUATION_FALLOFF,
    falloffCurveGuid: null,
    spatialisation: "equalPower",
    cone: null,
    doppler: null,
  };
}

export function fillEmptySourceClipName(
  payload: AudioPayload | unknown,
  assetName: string,
): AudioPayload {
  const audio = normalizeAudioPayload(payload);
  const name = assetName.trim();
  if (!name) return audio;
  let changed = false;
  const clips = audio.clips.map((clip) => {
    if (clip.chunkId !== AUDIO_DEFAULT_SOURCE_CHUNK) return clip;
    if (clip.name.trim() !== "") return clip;
    changed = true;
    return { ...clip, name };
  });
  return changed ? { ...audio, clips } : audio;
}

export function normalizeAudioPayload(value: unknown): AudioPayload {
  const source = asRecord(value);
  let pitchMin = clampPitch(source.pitchMin, 1);
  let pitchMax = clampPitch(source.pitchMax, 1);
  if (pitchMax < pitchMin) {
    const swap = pitchMin;
    pitchMin = pitchMax;
    pitchMax = swap;
  }
  return {
    volume: clampAudioGain(source.volume, 1),
    audioChannelGuid: nullableGuid(source.audioChannelGuid),
    soundAttenuationGuid: nullableGuid(source.soundAttenuationGuid),
    clips: normalizeAudioClips(source.clips),
    pitch: clampPitch(source.pitch, 1),
    pitchRandom: source.pitchRandom === true,
    pitchMin,
    pitchMax,
    loop: source.loop === true,
    playbackMode: source.playbackMode === "streamed" ? "streamed" : "decoded",
  };
}

export function pickWeightedAudioClip(
  clips: readonly AudioClipPayload[],
  random: () => number = Math.random,
): AudioClipPayload {
  const list = clips.length > 0 ? clips : [defaultAudioClip()];
  const total = list.reduce((sum, clip) => sum + Math.max(0, clip.weight), 0);
  const unit = Math.min(0.999999, Math.max(0, random()));
  // All-zero weights are equal weights.
  if (total <= 0) return list[Math.floor(unit * list.length)]!;
  const sample = unit * total;
  let cursor = 0;
  for (const clip of list) {
    cursor += Math.max(0, clip.weight);
    if (sample < cursor) return clip;
  }
  return list[list.length - 1]!;
}

export function resolveAudioPitch(
  payload: Pick<AudioPayload, "pitch" | "pitchRandom" | "pitchMin" | "pitchMax">,
  random: () => number = Math.random,
): number {
  if (!payload.pitchRandom) return clampPitch(payload.pitch, 1);
  const min = clampPitch(payload.pitchMin, 1);
  const max = clampPitch(payload.pitchMax, 1);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const t = Math.min(1, Math.max(0, random()));
  return lo + (hi - lo) * t;
}

export function audioClipCacheKey(assetGuid: string, chunkId: string): string {
  return `${assetGuid}:${chunkId}`;
}

export async function collectPackedAudioClipBlobs(options: {
  payload: unknown;
  readChunk: (chunkId: string) => Promise<Uint8Array | null | undefined>;
}): Promise<Uint8Array[] | null> {
  const audio = normalizeAudioPayload(options.payload);
  const blobs: Uint8Array[] = [];
  for (const clip of audio.clips) {
    const bytes = await options.readChunk(clip.chunkId);
    blobs.push(bytes && bytes.byteLength > 0 ? bytes : new Uint8Array());
  }
  if (blobs.every((blob) => blob.byteLength === 0)) return null;
  return blobs;
}

export function allocateAudioClipChunkId(
  existingChunkIds: readonly string[],
): string | null {
  const used = new Set(existingChunkIds);
  if (!used.has(AUDIO_DEFAULT_SOURCE_CHUNK)) return AUDIO_DEFAULT_SOURCE_CHUNK;
  const clipCount = [...used].filter(
    (id) =>
      id === AUDIO_DEFAULT_SOURCE_CHUNK ||
      id.startsWith(`${AUDIO_DEFAULT_SOURCE_CHUNK}:`),
  ).length;
  if (clipCount >= AUDIO_MAX_CLIPS) return null;
  for (let n = 2; n <= AUDIO_MAX_CLIPS + 8; n += 1) {
    const id = `${AUDIO_DEFAULT_SOURCE_CHUNK}:${n}`;
    if (!used.has(id)) return id;
  }
  return null;
}

/** The chunk an Audio clip is stored in. */
export function audioClipChunk(clip: { id: string; bytes: Uint8Array; mime: string }): {
  id: string;
  kind: string;
  mime: string;
  data: Uint8Array;
} {
  return { id: clip.id, kind: "audio", mime: clip.mime, data: clip.bytes };
}

/** The chunk removing clip `chunkId` drops: none for the default `source`, which is never removed. */
export function audioClipChunkToDrop(chunkId: string): string | null {
  return chunkId === AUDIO_DEFAULT_SOURCE_CHUNK ? null : chunkId;
}

function normalizeChannelEffect(value: unknown): AudioChannelEffect | null {
  const source = asRecord(value);
  if (source.kind === "environmentReverb" || source.kind === "muffleThroughWalls") {
    return { kind: source.kind, enabled: source.enabled === true };
  }
  return null;
}

const DEFAULT_CHANNEL_EFFECTS: AudioChannelEffect[] = [
  { kind: "environmentReverb", enabled: false },
  { kind: "muffleThroughWalls", enabled: false },
];

function ensureChannelEffects(effects: AudioChannelEffect[]): AudioChannelEffect[] {
  const seen = new Set<AudioChannelEffect["kind"]>();
  const next: AudioChannelEffect[] = [];
  for (const effect of effects) {
    if (seen.has(effect.kind)) continue;
    seen.add(effect.kind);
    next.push(effect);
  }
  for (const fallback of DEFAULT_CHANNEL_EFFECTS) {
    if (!seen.has(fallback.kind)) next.push(fallback);
  }
  return next;
}

export function setAudioChannelEffect(
  payload: AudioChannelPayload,
  kind: AudioChannelEffect["kind"],
  enabled: boolean,
): AudioChannelPayload {
  const effects = ensureChannelEffects(payload.effects).map((effect) =>
    effect.kind === kind ? { kind, enabled } : effect,
  );
  return { ...payload, effects };
}

export function normalizeAudioChannelPayload(value: unknown): AudioChannelPayload {
  const source = asRecord(value);
  const effects = Array.isArray(source.effects)
    ? source.effects
        .map(normalizeChannelEffect)
        .filter((entry): entry is AudioChannelEffect => entry !== null)
    : DEFAULT_CHANNEL_EFFECTS;
  return {
    parentChannelGuid: nullableGuid(source.parentChannelGuid),
    effects: ensureChannelEffects(
      effects.length > 0 ? effects : DEFAULT_CHANNEL_EFFECTS,
    ),
  };
}

export function normalizeAudioMixerPayload(value: unknown): AudioMixerPayload {
  const source = asRecord(value);
  const channels: AudioMixerChannelEntry[] = [];
  if (Array.isArray(source.channels)) {
    for (const entry of source.channels) {
      const row = asRecord(entry);
      const channelGuid = nullableGuid(row.channelGuid);
      if (!channelGuid) continue;
      channels.push({
        channelGuid,
        volume: clampAudioGain(row.volume, 1),
      });
    }
  }
  return {
    globalVolume: clampAudioGain(source.globalVolume, 1),
    channels,
  };
}

function normalizeCone(value: unknown): SoundAttenuationCone | null {
  if (!value || typeof value !== "object") return null;
  const source = asRecord(value);
  const innerAngle = nonNegative(source.innerAngle, 360);
  const outerAngle = Math.max(innerAngle, nonNegative(source.outerAngle, 360));
  return {
    innerAngle,
    outerAngle,
    outerGain: clampAudioGain(source.outerGain, 0),
  };
}

function normalizeDoppler(value: unknown): SoundAttenuationDoppler | null {
  if (!value || typeof value !== "object") return null;
  const source = asRecord(value);
  return {
    enabled: source.enabled === true,
    factor: nonNegative(source.factor, 1),
  };
}

export function normalizeSoundAttenuationPayload(
  value: unknown,
): SoundAttenuationPayload {
  const source = asRecord(value);
  const defaults = createDefaultSoundAttenuationPayload();
  let innerRadius = nonNegative(source.innerRadius, defaults.innerRadius);
  let maxRadius = nonNegative(source.maxRadius, defaults.maxRadius);
  if (maxRadius < innerRadius) {
    const swap = innerRadius;
    innerRadius = maxRadius;
    maxRadius = swap;
  }
  const falloff: SoundAttenuationFalloff = (SOUND_ATTENUATION_FALLOFFS as readonly unknown[]).includes(source.falloff)
    ? source.falloff as SoundAttenuationFalloff
    : DEFAULT_SOUND_ATTENUATION_FALLOFF;
  const spatialisation: SoundAttenuationSpatialisation =
    source.spatialisation === "hrtf" ? "hrtf" : "equalPower";
  return {
    innerRadius,
    maxRadius,
    falloff,
    falloffCurveGuid: nullableGuid(source.falloffCurveGuid),
    spatialisation,
    cone: normalizeCone(source.cone),
    doppler: normalizeDoppler(source.doppler),
  };
}

/**
 * A library entry for an attenuation payload. `floatCurve` returns the payload of the Float Curve asset with a guid
 * (`{ curve }`), or undefined when the library holds none; it is asked only for a Custom falloff's curve.
 */
export function soundAttenuationLibraryEntry(
  payload: unknown,
  floatCurve: (guid: string) => unknown,
): SoundAttenuationLibraryEntry {
  const attenuation = normalizeSoundAttenuationPayload(payload);
  const source = attenuation.falloff === "custom" && attenuation.falloffCurveGuid
    ? floatCurve(attenuation.falloffCurveGuid)
    : undefined;
  return {
    ...attenuation,
    customCurve: source === undefined || source === null ? null : normalizeCurveAssetPayload("float", source).curve,
  };
}

/**
 * The falloff curve an attenuation follows: its built-in curve, or for Custom the curve it carries. Custom without
 * a curve (none picked, or missing from the library) follows the default built-in and reports `missing`.
 */
export function resolveSoundAttenuationCurve(
  attenuation: Pick<SoundAttenuationPayload, "falloff"> & { customCurve?: Curve<number> | null },
): { curve: Curve<number>; missing: boolean } {
  if (attenuation.falloff !== "custom") {
    return {
      curve: BUILT_IN_FALLOFF_CURVES[attenuation.falloff] ?? BUILT_IN_FALLOFF_CURVES[DEFAULT_SOUND_ATTENUATION_FALLOFF],
      missing: false,
    };
  }
  if (attenuation.customCurve) return { curve: attenuation.customCurve, missing: false };
  return { curve: BUILT_IN_FALLOFF_CURVES[DEFAULT_SOUND_ATTENUATION_FALLOFF], missing: true };
}

/** An audio asset as a message names it: `Kind "Name"` when its name is known, else `fallback` (never its guid). */
function audioAssetLabel(kind: string, name: string | undefined, fallback: string): string {
  return name?.trim() ? `${kind} "${name.trim()}"` : fallback;
}

/** `name` is the Audio asset's name, for the messages; without it they say "An Audio asset". */
export function resolveAudioReferences(
  payload: AudioPayload | unknown,
  knownGuids: ReadonlySet<string>,
  name?: string,
): { payload: AudioPayload; diagnostics: AudioDiagnostic[] } {
  const audio = normalizeAudioPayload(payload);
  const diagnostics: AudioDiagnostic[] = [];
  let audioChannelGuid = audio.audioChannelGuid;
  let soundAttenuationGuid = audio.soundAttenuationGuid;
  if (audioChannelGuid && !knownGuids.has(audioChannelGuid)) {
    diagnostics.push({
      code: "audio.missing_channel",
      message: `${audioAssetLabel("Audio", name, "An Audio asset")} plays through an Audio Channel that is no longer in this project, so it plays through none. Choose another Audio Channel on it.`,
      guid: audioChannelGuid,
    });
    audioChannelGuid = null;
  }
  if (soundAttenuationGuid && !knownGuids.has(soundAttenuationGuid)) {
    diagnostics.push({
      code: "audio.missing_attenuation",
      message: `${audioAssetLabel("Audio", name, "An Audio asset")} uses a Sound Attenuation that is no longer in this project, so it plays at full volume everywhere. Choose another Sound Attenuation on it.`,
      guid: soundAttenuationGuid,
    });
    soundAttenuationGuid = null;
  }
  return {
    payload: { ...audio, audioChannelGuid, soundAttenuationGuid },
    diagnostics,
  };
}

export function validateAudioMixer(
  mixer: AudioMixerPayload,
): AudioValidationResult {
  const seen = new Set<string>();
  const diagnostics: AudioDiagnostic[] = [];
  for (const entry of mixer.channels) {
    if (seen.has(entry.channelGuid)) {
      diagnostics.push({
        code: "audio.mixer.duplicate_channel",
        message: "The Audio Mixer lists the same Audio Channel more than once. Remove the extra one.",
        guid: entry.channelGuid,
      });
    }
    seen.add(entry.channelGuid);
  }
  return { ok: diagnostics.length === 0, diagnostics };
}

/**
 * True when `start` lies on a parent cycle: its parent chain returns to it.
 * A channel whose chain only leads into a cycle is not on it, and keeps its
 * own parent.
 */
export function audioChannelHasParentCycle(
  parents: ReadonlyMap<string, string | null>,
  start: string,
): boolean {
  const seen = new Set<string>();
  let current: string | null | undefined = parents.get(start) ?? null;
  while (current && !seen.has(current)) {
    if (current === start) return true;
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

/** `nameOf` names the channels in the messages. */
export function validateAudioChannelGraph(
  channels: Record<string, Pick<AudioChannelPayload, "parentChannelGuid">>,
  nameOf?: (guid: string) => string | undefined,
): AudioValidationResult & { resolvedParents: Record<string, string | null> } {
  const parents = new Map<string, string | null>();
  for (const [guid, channel] of Object.entries(channels)) {
    parents.set(guid, channel.parentChannelGuid);
  }
  const diagnostics: AudioDiagnostic[] = [];
  const resolvedParents: Record<string, string | null> = {};
  let cyclic = false;
  for (const guid of Object.keys(channels)) {
    const parent = channels[guid]!.parentChannelGuid;
    if (parent && !parents.has(parent)) {
      diagnostics.push({
        code: "audio.channel.missing_parent",
        message: `${audioAssetLabel("Audio Channel", nameOf?.(guid), "An Audio Channel")} sits under a Parent Channel that is no longer in this project, so it sits under none. Choose another Parent Channel on it.`,
        guid: parent,
      });
      resolvedParents[guid] = null;
    } else if (audioChannelHasParentCycle(parents, guid)) {
      cyclic = true;
      resolvedParents[guid] = null;
    } else {
      resolvedParents[guid] = parent;
    }
  }
  if (cyclic) {
    diagnostics.push({
      code: "audio.channel.parent_cycle",
      message: "Audio Channels form a loop through their Parent Channels, so the channels in it sit under none. Choose another Parent Channel on one of them.",
    });
  }
  return { ok: !cyclic, diagnostics, resolvedParents };
}

export function sanitizeAudioLibrary(input: {
  audio: ReadonlyMap<string, AudioPayload | unknown>;
  channels: ReadonlyMap<string, AudioChannelPayload>;
  attenuations: ReadonlyMap<string, SoundAttenuationLibraryEntry>;
  /** An asset's name by guid, for the messages. */
  nameOf?: (guid: string) => string | undefined;
}): {
  audio: Map<string, AudioPayload>;
  channels: Map<string, AudioChannelPayload>;
  attenuations: Map<string, ResolvedSoundAttenuation>;
  diagnostics: AudioDiagnostic[];
} {
  const diagnostics: AudioDiagnostic[] = [];
  const known = new Set([
    ...input.channels.keys(),
    ...input.attenuations.keys(),
  ]);
  const audio = new Map<string, AudioPayload>();
  for (const [guid, payload] of input.audio) {
    const resolved = resolveAudioReferences(payload, known, input.nameOf?.(guid));
    diagnostics.push(...resolved.diagnostics);
    audio.set(guid, resolved.payload);
  }
  const graph = validateAudioChannelGraph(
    Object.fromEntries(
      [...input.channels].map(([guid, channel]) => [
        guid,
        { parentChannelGuid: channel.parentChannelGuid },
      ]),
    ),
    input.nameOf,
  );
  diagnostics.push(...graph.diagnostics);
  const channels = new Map<string, AudioChannelPayload>();
  for (const [guid, channel] of input.channels) {
    channels.set(guid, {
      ...channel,
      parentChannelGuid: graph.resolvedParents[guid] ?? null,
    });
  }
  const attenuations = new Map<string, ResolvedSoundAttenuation>();
  for (const [guid, entry] of input.attenuations) {
    const resolved = resolveSoundAttenuationCurve(entry);
    if (resolved.missing) {
      diagnostics.push({
        code: "audio.missing_falloff_curve",
        message: `${audioAssetLabel("Sound Attenuation", input.nameOf?.(guid), "A Sound Attenuation")} has a Custom Falloff with no Falloff Curve it can use, so it falls off as ${SOUND_ATTENUATION_FALLOFF_LABELS[DEFAULT_SOUND_ATTENUATION_FALLOFF]}. Choose a Falloff Curve, or another Falloff.`,
        guid,
      });
    }
    const { customCurve: _customCurve, ...payload } = entry;
    void _customCurve;
    attenuations.set(guid, { ...payload, curve: resolved.curve });
  }
  return { audio, channels, attenuations, diagnostics };
}

function collectGuids(values: Array<string | null | undefined>): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    if (value) unique.add(value);
  }
  return [...unique].sort();
}

export function audioAssetDependencies(
  assetType: string,
  payload: Record<string, unknown>,
): string[] {
  if (assetType === "Audio") {
    const audio = normalizeAudioPayload(payload);
    return collectGuids([audio.audioChannelGuid, audio.soundAttenuationGuid]);
  }
  if (assetType === "AudioMixer") {
    const mixer = normalizeAudioMixerPayload(payload);
    return collectGuids(mixer.channels.map((entry) => entry.channelGuid));
  }
  if (assetType === "AudioChannel") {
    const channel = normalizeAudioChannelPayload(payload);
    return collectGuids([channel.parentChannelGuid]);
  }
  if (assetType === "SoundAttenuation") {
    // A Custom falloff plays its curve, so the curve loads and ships with the attenuation.
    const attenuation = normalizeSoundAttenuationPayload(payload);
    return attenuation.falloff === "custom" ? collectGuids([attenuation.falloffCurveGuid]) : [];
  }
  return [];
}

export type AudioPlaybackResolution = {
  gain: number;
  channelGuids: string[];
  environmentReverb: boolean;
  muffleThroughWalls: boolean;
  playbackMode: AudioPlaybackMode;
};

export function resolveAudioPlayback(options: {
  audio: AudioPayload | unknown;
  playCallVolume: number;
  mixer: AudioMixerPayload | null;
  channels: ReadonlyMap<string, AudioChannelPayload>;
  sessionChannelVolumes?: ReadonlyMap<string, number>;
  sessionGlobalVolume?: number | null;
}): AudioPlaybackResolution {
  const audio = normalizeAudioPayload(options.audio);
  const channelGuids: string[] = [];
  let environmentReverb = false;
  let muffleThroughWalls = false;
  const start = audio.audioChannelGuid;
  if (start) {
    const seen = new Set<string>();
    let current: string | null = start;
    while (current && !seen.has(current)) {
      seen.add(current);
      channelGuids.push(current);
      const channel = options.channels.get(current);
      if (
        channel?.effects.some(
          (effect) => effect.kind === "environmentReverb" && effect.enabled,
        )
      ) {
        environmentReverb = true;
      }
      if (
        channel?.effects.some(
          (effect) => effect.kind === "muffleThroughWalls" && effect.enabled,
        )
      ) {
        muffleThroughWalls = true;
      }
      current = channel?.parentChannelGuid ?? null;
    }
  }
  const mixer = options.mixer;
  const channelGains: number[] = [];
  if (mixer) {
    const byGuid = new Map(
      mixer.channels.map((entry) => [entry.channelGuid, entry.volume] as const),
    );
    for (const guid of channelGuids) {
      const session = options.sessionChannelVolumes?.get(guid);
      const fallback = byGuid.get(guid);
      if (session !== undefined) channelGains.push(clampAudioGain(session));
      else if (fallback !== undefined) channelGains.push(clampAudioGain(fallback));
    }
  }
  const globalGain =
    mixer === null
      ? undefined
      : options.sessionGlobalVolume !== undefined &&
          options.sessionGlobalVolume !== null
        ? options.sessionGlobalVolume
        : mixer.globalVolume;
  return {
    gain: computeAudioOutputGain({
      assetVolume: audio.volume,
      playCallVolume: options.playCallVolume,
      channelGains: mixer ? channelGains : undefined,
      globalGain,
    }),
    channelGuids,
    environmentReverb,
    muffleThroughWalls,
    playbackMode: audio.playbackMode,
  };
}

export function computeAudioOutputGain(options: {
  assetVolume: number;
  playCallVolume: number;
  channelGains?: readonly number[];
  globalGain?: number;
}): number {
  let gain =
    clampAudioGain(options.assetVolume) * clampAudioGain(options.playCallVolume);
  for (const channel of options.channelGains ?? []) {
    gain *= clampAudioGain(channel);
  }
  if (options.globalGain !== undefined) {
    gain *= clampAudioGain(options.globalGain);
  }
  return clampAudioGain(gain);
}

/**
 * A falloff curve's volume at `t` (0 at Inner Radius, 1 at Max Radius): the curve at `t` clamped to 0..1, the value
 * clamped to 0..1. A `t` or value that is not a finite number is silence, never full volume.
 */
export function sampleFalloffCurve(curve: Curve<number>, t: number): number {
  if (Number.isNaN(t)) return 0;
  const value = evaluateCurve("float", curve, t < 0 ? 0 : t > 1 ? 1 : t);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 : value;
}

/**
 * Distance gain of a spatial sound: full volume up to Inner Radius, the falloff curve between the radii (X 0 at Inner
 * Radius, 1 at Max Radius), and silent beyond Max Radius, so a curve that ends above 0 cuts off there. Max Radius
 * equal to Inner Radius is a hard edge: full volume up to it, silent beyond. A distance that is not a finite number
 * is silent. Playback applies this gain itself (the browser panner only pans), so it is what players hear.
 */
export function computeAttenuationGain(
  distance: number,
  attenuation: Pick<ResolvedSoundAttenuation, "innerRadius" | "maxRadius" | "curve">,
): number {
  if (typeof distance !== "number" || !Number.isFinite(distance)) return 0;
  const inner = attenuation.innerRadius;
  const max = attenuation.maxRadius;
  if (distance <= inner) return 1;
  if (!(distance <= max)) return 0;
  return sampleFalloffCurve(attenuation.curve, (distance - inner) / (max - inner));
}

/** Web Audio no longer has PannerNode Doppler; playbackRate carries the authored factor. */
export function computeDopplerPlaybackRate(options: {
  emitter: { x: number; y: number; z: number };
  previousEmitter: { x: number; y: number; z: number } | null;
  listener: { x: number; y: number; z: number };
  dt: number;
  factor: number;
}): number {
  if (!options.previousEmitter || !(options.dt > 0) || !(options.factor > 0)) {
    return 1;
  }
  const vx = (options.emitter.x - options.previousEmitter.x) / options.dt;
  const vy = (options.emitter.y - options.previousEmitter.y) / options.dt;
  const vz = (options.emitter.z - options.previousEmitter.z) / options.dt;
  const dx = options.listener.x - options.emitter.x;
  const dy = options.listener.y - options.emitter.y;
  const dz = options.listener.z - options.emitter.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-4) return 1;
  const radialTowardListener = (vx * dx + vy * dy + vz * dz) / distance;
  const rate = 1 + options.factor * (radialTowardListener / AUDIO_SPEED_OF_SOUND);
  if (rate < 0.25) return 0.25;
  if (rate > 4) return 4;
  return rate;
}

/**
 * The Sound Attenuation plot: volume by distance from 0 to `attenuationPlotEnd`, the curve sampled `samples` times
 * between the radii. Where the volume jumps (at Inner Radius when the curve does not start at 1, at Max Radius when
 * it does not end at 0) two points share the distance, so the line draws the step.
 */
export function attenuationPlotPoints(
  attenuation: Pick<ResolvedSoundAttenuation, "innerRadius" | "maxRadius" | "curve">,
  samples = 32,
): Array<{ distance: number; gain: number }> {
  const inner = attenuation.innerRadius;
  const max = attenuation.maxRadius;
  const points: Array<{ distance: number; gain: number }> = [{ distance: 0, gain: 1 }];
  if (inner > 0) points.push({ distance: inner, gain: 1 });
  if (max > inner) {
    const count = Math.max(2, samples);
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      points.push({ distance: inner + t * (max - inner), gain: sampleFalloffCurve(attenuation.curve, t) });
    }
  }
  if (points[points.length - 1]!.gain !== 0) points.push({ distance: max, gain: 0 });
  points.push({ distance: attenuationPlotEnd(attenuation), gain: 0 });
  return points;
}

/** The distance the Sound Attenuation plot ends at: a tenth past Max Radius, so a cut there shows; at least 1 m. */
export function attenuationPlotEnd(attenuation: Pick<SoundAttenuationPayload, "maxRadius">): number {
  return Math.max((attenuation.maxRadius * 11) / 10, UNITS_PER_METRE);
}

/**
 * Packed Audio envelope: magic `HPAU`, `u16 version`, `u16 flags` (none
 * defined, must be 0), `u32 jsonLength`, the payload JSON, `u32 clipCount`,
 * then each clip as `u32 length` and its bytes. All integers little-endian.
 * `clipCount` is 0 for a metadata-only envelope (exported streamed Audio).
 */
const PACKED_AUDIO_MAGIC = new Uint8Array([0x48, 0x50, 0x41, 0x55]); // HPAU
const PACKED_AUDIO_VERSION = 1;
const PACKED_AUDIO_PREFIX_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Pack Audio JSON payload with its clips' source bytes so export can ship both. */
export function encodePackedAudioAsset(
  payload: AudioPayload | Record<string, unknown>,
  source: Uint8Array | readonly Uint8Array[],
): Uint8Array {
  const json = encoder.encode(JSON.stringify(normalizeAudioPayload(payload)));
  const blobs = Array.isArray(source) ? source : [source];
  const prefix = new Uint8Array(PACKED_AUDIO_PREFIX_BYTES);
  const view = new DataView(prefix.buffer);
  prefix.set(PACKED_AUDIO_MAGIC, 0);
  view.setUint16(4, PACKED_AUDIO_VERSION, true);
  view.setUint16(6, 0, true);
  view.setUint32(8, json.byteLength, true);
  const parts: Uint8Array[] = [prefix, json, writeU32LE(blobs.length)];
  for (const blob of blobs) parts.push(writeU32LE(blob.byteLength), blob);
  return concatBytes(parts);
}

function hasPackedAudioMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PACKED_AUDIO_MAGIC.length) return false;
  for (let i = 0; i < PACKED_AUDIO_MAGIC.length; i++) {
    if (bytes[i] !== PACKED_AUDIO_MAGIC[i]) return false;
  }
  return true;
}

/** End of the JSON; throws for an `HPAU` envelope this engine cannot read. */
function packedAudioJsonEnd(bytes: Uint8Array): number {
  if (bytes.byteLength < PACKED_AUDIO_PREFIX_BYTES) throw new Error("Invalid HPAU audio envelope: truncated header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  if (version !== PACKED_AUDIO_VERSION) throw new Error(`Unsupported HPAU audio envelope version: ${version}`);
  if (view.getUint16(6, true) !== 0) throw new Error("Invalid HPAU audio envelope: unknown flags");
  const jsonEnd = PACKED_AUDIO_PREFIX_BYTES + view.getUint32(8, true);
  if (jsonEnd > bytes.byteLength) throw new Error("Invalid HPAU audio envelope: truncated payload");
  return jsonEnd;
}

/**
 * JSON payload from an `HPAU` envelope without copying clip blobs; null for
 * bytes that are not an envelope (raw WAV / MP3 / OGG). Throws for a
 * malformed envelope.
 */
export function peekPackedAudioPayload(bytes: Uint8Array): AudioPayload | null {
  if (!hasPackedAudioMagic(bytes)) return null;
  const jsonEnd = packedAudioJsonEnd(bytes);
  return normalizeAudioPayload(JSON.parse(decoder.decode(bytes.subarray(PACKED_AUDIO_PREFIX_BYTES, jsonEnd))));
}

/**
 * Unwrap a packed Audio envelope into its payload and clips (views, not
 * copies); raw WAV / MP3 / OGG returns null. Throws for a malformed envelope.
 */
export function decodePackedAudioAsset(
  bytes: Uint8Array,
): { payload: AudioPayload; source: Uint8Array; sources: Uint8Array[] } | null {
  const payload = peekPackedAudioPayload(bytes);
  if (!payload) return null;
  let offset = packedAudioJsonEnd(bytes);
  if (offset + 4 > bytes.byteLength) throw new Error("Invalid HPAU audio envelope: missing clip count");
  const count = readU32LE(bytes, offset);
  offset += 4;
  if (count > AUDIO_MAX_CLIPS) throw new Error(`Invalid HPAU audio envelope: ${count} clips`);
  const sources: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.byteLength) throw new Error("Invalid HPAU audio envelope: truncated clip table");
    const length = readU32LE(bytes, offset);
    offset += 4;
    if (offset + length > bytes.byteLength) throw new Error("Invalid HPAU audio envelope: truncated clip");
    sources.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== bytes.byteLength) throw new Error("Invalid HPAU audio envelope: trailing bytes");
  return { payload, source: sources[0] ?? new Uint8Array(), sources };
}

/** One clip's bytes from an HPAU envelope; anything else holds no clip. */
export function extractPackedAudioClipBytes(
  bytes: Uint8Array,
  chunkId: string,
): Uint8Array | null {
  const packed = decodePackedAudioAsset(bytes);
  if (!packed) return null;
  const index = packed.payload.clips.findIndex((clip) => clip.chunkId === chunkId);
  if (index >= 0) {
    const clipBytes = packed.sources[index];
    return clipBytes && clipBytes.byteLength > 0 ? clipBytes : null;
  }
  if (chunkId === AUDIO_DEFAULT_SOURCE_CHUNK) {
    return packed.source.byteLength > 0 ? packed.source : null;
  }
  return null;
}

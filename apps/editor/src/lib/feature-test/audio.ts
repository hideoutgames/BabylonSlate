import {
  createDefaultAudioChannelPayload,
  createDefaultAudioMixerPayload,
  createDefaultSoundAttenuationPayload,
  normalizeAudioMixerPayload,
  normalizeAudioPayload,
  setAudioChannelEffect,
  validateAudioMixer,
  type AudioChannelPayload,
  type AudioMixerPayload,
  type AudioPayload,
  type SoundAttenuationPayload,
} from "@haptic/assets";
import { lookAtRotation, type SerializedActor } from "@haptic/core";
import { actor, comp, meshComp, tf, type FeatureTestClassRef, type FeatureTestContext, type Vec3 } from "./context";
import { classGraph, gExec, gNode, gWire, printString, type GraphEdge, type GraphNode } from "./graph";
import { FEATURE_TEST_OPTIONAL_SLOTS } from "./engine-content-files";
import { m } from "./layout";

/**
 * Audio area: a three-level Audio Channel hierarchy, three Sound Attenuations
 * (two built-in falloffs and a Custom one following a Float Curve), the
 * project Audio Mixer, the optional CC0 loop / one-shot Audio assets and
 * Audio Component emitters. No audio is generated: an empty slot leaves its
 * Audio ref null and the matching emitters silent.
 */

/** Folder under `assets/FeatureTest/` for every audio asset. */
const FEATURE_TEST_AUDIO_FOLDER = "Audio";

/** Asset names, so tests and docs can find them by path. */
const FEATURE_TEST_AUDIO_NAMES = {
  /** Root channel (no effects). */
  masterChannel: "FT_AudioMaster",
  /** Child of Master with environment reverb and wall muffling. */
  worldChannel: "FT_AudioWorld",
  /** Child of World; inherits its effects. */
  cueChannel: "FT_AudioCues",
  /** Inverse falloff, 2–20 m, directional cone and Doppler. */
  nearAttenuation: "FT_AudioNear",
  /** Linear falloff, 20–150 m, HRTF panning. */
  wideAttenuation: "FT_AudioWide",
  /** Custom falloff following `FT_AudioFalloffCurve`, 4–24 m; the curve ends above 0, so it cuts off at Max Radius. */
  shapedAttenuation: "FT_AudioShaped",
  /** Float Curve `FT_AudioShaped` falls off along: a held shelf, then a drop to 0.2. */
  falloffCurve: "FT_AudioFalloffCurve",
  /** Selected in Project Settings → Audio. */
  mixer: "FT_AudioMixer",
  /** Optional slot `FT_Loop.*` imported as a looping, spatial World sound. */
  loop: "FT_AudioLoop",
  /** Optional slot `FT_OneShot.*` imported as a Cues sound. */
  oneShot: "FT_AudioOneShot",
  /** Optional slot `FT_OneShot.*` imported again as a Cues sound on `FT_AudioShaped`. */
  shapedCue: "FT_AudioShapedCue",
  /** Logic-only Class that checks the mixer and a sound handle in Play. */
  mixProbe: "FT_AudioMixProbe",
} as const;

const NAMES = FEATURE_TEST_AUDIO_NAMES;
const FOLDER = FEATURE_TEST_AUDIO_FOLDER;

/** `FT_AudioFalloffCurve`: full volume held through the first half, then a drop that ends at 0.2 (a cut at Max Radius). */
const FALLOFF_CURVE = {
  Keys: [
    { Time: 0, Value: 1, Interpolation: "auto", ArriveTangent: 0, LeaveTangent: 0 },
    { Time: 0.45, Value: 0.85, Interpolation: "auto", ArriveTangent: 0, LeaveTangent: 0 },
    { Time: 0.8, Value: 0.35, Interpolation: "auto", ArriveTangent: 0, LeaveTangent: 0 },
    { Time: 1, Value: 0.2, Interpolation: "auto", ArriveTangent: 0, LeaveTangent: 0 },
  ],
  Before: "constant",
  After: "constant",
};

/** Mixer table: per-channel default gains (the gain chain multiplies them). */
const MIXER_GLOBAL_VOLUME = 0.8;
const CHANNEL_VOLUMES = { master: 1, world: 0.9, cues: 0.75 } as const;

/**
 * Create channels (parent first), attenuations, the optional Audio imports and
 * the mixer, fill `ctx.assets.audio`, and select the mixer in Project Settings.
 */
export async function buildFeatureTestAudio(ctx: FeatureTestContext): Promise<void> {
  const master = await createChannel(ctx, NAMES.masterChannel, createDefaultAudioChannelPayload());
  const world = await createChannel(
    ctx,
    NAMES.worldChannel,
    setAudioChannelEffect(
      setAudioChannelEffect({ ...createDefaultAudioChannelPayload(), parentChannelGuid: master }, "environmentReverb", true),
      "muffleThroughWalls",
      true,
    ),
  );
  const cues = await createChannel(ctx, NAMES.cueChannel, {
    ...createDefaultAudioChannelPayload(),
    parentChannelGuid: world,
  });

  const near = await createAttenuation(ctx, NAMES.nearAttenuation, {
    ...createDefaultSoundAttenuationPayload(),
    innerRadius: m(2),
    maxRadius: m(20),
    falloff: "inverse",
    spatialisation: "equalPower",
    cone: { innerAngle: 120, outerAngle: 260, outerGain: 0.3 },
    doppler: { enabled: true, factor: 1 },
  });
  const wide = await createAttenuation(ctx, NAMES.wideAttenuation, {
    ...createDefaultSoundAttenuationPayload(),
    innerRadius: m(20),
    maxRadius: m(150),
    falloff: "linear",
    spatialisation: "hrtf",
  });
  const falloffCurve = (await ctx.createAsset("FloatCurve", FOLDER, NAMES.falloffCurve, {
    payload: () => ({ curve: FALLOFF_CURVE }),
  })).guid;
  const shaped = await createAttenuation(ctx, NAMES.shapedAttenuation, {
    ...createDefaultSoundAttenuationPayload(),
    innerRadius: m(4),
    maxRadius: m(24),
    falloff: "custom",
    falloffCurveGuid: falloffCurve,
  });

  // Deterministic playback: one clip per asset and no random pitch.
  // Loop exercises Streamed playback; one-shot exercises Decoded playback.
  const loop = await importOptionalAudio(ctx, FEATURE_TEST_OPTIONAL_SLOTS.loopAudio, NAMES.loop, {
    playbackMode: "streamed",
    loop: true,
    volume: 0.7,
    audioChannelGuid: world,
    soundAttenuationGuid: near,
  });
  const oneShot = await importOptionalAudio(ctx, FEATURE_TEST_OPTIONAL_SLOTS.oneShotAudio, NAMES.oneShot, {
    playbackMode: "decoded",
    loop: false,
    volume: 0.8,
    audioChannelGuid: cues,
    soundAttenuationGuid: wide,
  });
  const shapedCue = await importOptionalAudio(ctx, FEATURE_TEST_OPTIONAL_SLOTS.oneShotAudio, NAMES.shapedCue, {
    playbackMode: "decoded",
    loop: false,
    volume: 0.8,
    audioChannelGuid: cues,
    soundAttenuationGuid: shaped,
  });

  const mixerPayload: AudioMixerPayload = {
    ...createDefaultAudioMixerPayload(),
    globalVolume: MIXER_GLOBAL_VOLUME,
    channels: [
      { channelGuid: master, volume: CHANNEL_VOLUMES.master },
      { channelGuid: world, volume: CHANNEL_VOLUMES.world },
      { channelGuid: cues, volume: CHANNEL_VOLUMES.cues },
    ],
  };
  const mixerCheck = validateAudioMixer(normalizeAudioMixerPayload(mixerPayload));
  if (!mixerCheck.ok) throw new Error(mixerCheck.diagnostics.map((entry) => entry.message).join("; "));
  const mixer = (await ctx.createAsset("AudioMixer", FOLDER, NAMES.mixer, { payload: record(mixerPayload) })).guid;

  Object.assign(ctx.assets.audio, { loop, oneShot, shapedCue, mixer, channel: world, attenuation: near });
  mixProbeByContext.set(ctx, await saveMixProbe(ctx, cues, oneShot));
  ctx.patchSettings((settings) => ({
    ...settings,
    audio: { ...settings.audio, audioMixerGuid: mixer, occlusionEnabled: true },
  }));
}

/**
 * `Audio` zone: floor, three Audio Component emitters (spatial loop, one-shot
 * cue, cue forced to loop by the component), a static muffle wall and back
 * wall, captions, and a listener camera (`possess "Audio Listener Camera"`).
 * Emitters always exist; their Audio is null when the CC0 slot is empty.
 */
export async function placeFeatureTestAudio(ctx: FeatureTestContext): Promise<void> {
  const zone = ctx.zone("audio");
  const add = (next: SerializedActor) => ctx.addActor(next, { zone: "audio" });
  zone.floor();
  const { loop, oneShot, shapedCue } = ctx.assets.audio;
  const surface = ctx.assets.materials.surface ?? null;
  const emissive = ctx.assets.materials.emissive ?? null;
  const font = ctx.assets.fonts.facetype || null;

  add(emitter("ft-audio-loop", "Spatial Loop Emitter", zone.at(-5, 1, 2), "cylinder", emissive, {
    audioAssetGuid: loop,
    loop: true,
    volume: 1,
  }));
  add(emitter("ft-audio-one-shot", "One Shot Cue Emitter", zone.at(2, 1, 2), "sphere", surface, {
    audioAssetGuid: oneShot,
    loop: false,
    volume: 0.8,
  }));
  // The shaped cue (Custom falloff) forced to loop, so its curve is heard the whole time.
  add(emitter("ft-audio-cue-loop", "Looping Cue Emitter", zone.at(7, 1, 2), "sphere", emissive, {
    audioAssetGuid: shapedCue,
    loop: true,
    volume: 0.5,
  }));

  // Static meshes: the wall sits between the loop emitter and the listener (muffling)
  // and both feed the scene's reverb bake.
  add(wall("ft-audio-muffle-wall", "Muffle Wall", zone.at(-5, 1.2, -2), [4, 2.4, 0.3], surface));
  add(wall("ft-audio-back-wall", "Reverb Back Wall", zone.at(1, 2, 8), [20, 4, 0.3], surface));

  const listener = zone.at(0, 4, -11);
  const listenerView = tf(listener, { rotation: lookAtRotation(listener, zone.at(0, 1, 2)) });
  add(actor("ft-audio-listener", "Audio Listener Camera", listenerView, [
    comp("ft-audio-listener-cam", "CameraComponent", { fieldOfView: 60, farClip: m(120) }),
  ]));

  const mixProbe = mixProbeByContext.get(ctx);
  if (!mixProbe) throw new Error("FeatureTest audio must be built before placement.");
  add(actor("ft-audio-mix-probe", "Audio Mix Probe", tf(zone.at(0, 0, -6)), [], { classId: mixProbe.classId }));

  const slotLabel = (guid: string | null, label: string) => (guid ? label : `${label} (Empty Slot)`);
  add(caption("ft-audio-caption-loop", "Loop Caption", zone.at(-5, 0.3, -5), slotLabel(loop, "Spatial Loop"), font));
  add(caption("ft-audio-caption-cues", "Cue Caption", zone.at(4.5, 0.3, -5), slotLabel(oneShot, "Cue One Shot and Shaped Loop"), font));
}

// ---------------------------------------------------------------------------
// Mix probe

const mixProbeByContext = new WeakMap<FeatureTestContext, FeatureTestClassRef>();

/** What the mix probe sets `FT_AudioCues` to and reads back, before restoring the mixer's value. */
const PROBE_CUES_VOLUME = 0.5;

/** The lines `FT_AudioMixProbe` prints once its checks pass (the gate requires them; the second only with the one-shot slot). */
const FEATURE_TEST_AUDIO_PROBE_LINES = {
  mixer: `FT_AudioMixProbe read the mixer and set FT_AudioCues to ${PROBE_CUES_VOLUME}`,
  sound: "FT_AudioMixProbe played, paused and stopped FT_AudioOneShot",
} as const;

/**
 * `FT_AudioMixProbe`: on Begin Play, Get Global Volume and Get Channel Volume read the project mixer's values
 * (0.8 and the Cues channel's 0.75); Set Channel Volume sets Cues to 0.5, which reads back, then restores 0.75. With
 * the one-shot slot it plays `FT_AudioOneShot` silently (Volume 0) and checks the handle: Is Sound Playing, Pause
 * Sound and Is Sound Paused, Stop Sound and Is Sound Playing false. Each part prints a line the scene check requires.
 */
async function saveMixProbe(ctx: FeatureTestContext, cues: string, oneShot: string | null): Promise<FeatureTestClassRef> {
  const nodes: GraphNode[] = [
    gNode("begin", "flow.event.beginPlay", 0, 0),
    gNode("global", "audio.getGlobalVolume", 240, 200),
    gNode("assert-global", "debug.assertEqual", 240, 0, { "default:expected": MIXER_GLOBAL_VOLUME, "default:message": "Get Global Volume did not read the mixer's Global Volume" }),
    gNode("cues", "audio.getChannelVolume", 500, 200, { "default:channel": cues }),
    gNode("assert-cues", "debug.assertEqual", 500, 0, { "default:expected": CHANNEL_VOLUMES.cues, "default:message": "Get Channel Volume did not read the mixer's FT_AudioCues volume" }),
    gNode("set-cues", "audio.setChannelVolume", 760, 0, { "default:channel": cues, "default:volume": PROBE_CUES_VOLUME }),
    gNode("cues-set", "audio.getChannelVolume", 1020, 200, { "default:channel": cues }),
    gNode("assert-cues-set", "debug.assertEqual", 1020, 0, { "default:expected": PROBE_CUES_VOLUME, "default:message": "Set Channel Volume did not change FT_AudioCues" }),
    gNode("restore-cues", "audio.setChannelVolume", 1280, 0, { "default:channel": cues, "default:volume": CHANNEL_VOLUMES.cues }),
    printString("heard-mixer", 1540, 0, FEATURE_TEST_AUDIO_PROBE_LINES.mixer),
  ];
  const edges: GraphEdge[] = [
    gExec("begin", "assert-global"),
    gExec("assert-global", "assert-cues"),
    gExec("assert-cues", "set-cues"),
    gExec("set-cues", "assert-cues-set"),
    gExec("assert-cues-set", "restore-cues"),
    gExec("restore-cues", "heard-mixer"),
    gWire("global", "volume", "assert-global", "actual"),
    gWire("cues", "volume", "assert-cues", "actual"),
    gWire("cues-set", "volume", "assert-cues-set", "actual"),
  ];
  if (oneShot) {
    nodes.push(
      // Volume 0: the check is about the handle, so nothing is heard.
      gNode("play", "audio.playAttached", 1800, 0, { "default:asset": oneShot, "default:volume": 0 }),
      gNode("playing", "audio.isSoundPlaying", 2060, 200),
      gNode("assert-playing", "debug.assert", 2060, 0, { "default:message": "Is Sound Playing read false for a sound Play Sound Attached started" }),
      gNode("pause", "audio.pauseSound", 2320, 0),
      gNode("paused", "audio.isSoundPaused", 2580, 200),
      gNode("assert-paused", "debug.assert", 2580, 0, { "default:message": "Pause Sound did not pause the sound" }),
      gNode("stop", "audio.stopSound", 2840, 0),
      gNode("stopped", "audio.isSoundPlaying", 3100, 200),
      gNode("assert-stopped", "debug.assertEqual", 3100, 0, { "default:expected": false, "default:message": "Is Sound Playing read true after Stop Sound" }),
      gNode("play-2d", "audio.play2D", 3360, 0, { "default:asset": oneShot, "default:volume": 0 }),
      gNode("playing-2d", "audio.isSoundPlaying", 3620, 200),
      gNode("assert-playing-2d", "debug.assert", 3620, 0, { "default:message": "Is Sound Playing read false for a sound Play Sound 2D started" }),
      gNode("stop-2d", "audio.stopSound", 3880, 0),
      printString("heard-sound", 4140, 0, FEATURE_TEST_AUDIO_PROBE_LINES.sound),
    );
    edges.push(
      gExec("heard-mixer", "play"),
      gExec("play", "assert-playing"),
      gExec("assert-playing", "pause"),
      gExec("pause", "assert-paused"),
      gExec("assert-paused", "stop"),
      gExec("stop", "assert-stopped"),
      gExec("assert-stopped", "play-2d"),
      gExec("play-2d", "assert-playing-2d"),
      gExec("assert-playing-2d", "stop-2d"),
      gExec("stop-2d", "heard-sound"),
      ...["playing", "pause", "paused", "stop", "stopped"].map((id) => gWire("play", "handle", id, "handle")),
      ...["playing-2d", "stop-2d"].map((id) => gWire("play-2d", "handle", id, "handle")),
      gWire("playing-2d", "playing", "assert-playing-2d", "condition"),
      gWire("playing", "playing", "assert-playing", "condition"),
      gWire("paused", "paused", "assert-paused", "condition"),
      gWire("stopped", "playing", "assert-stopped", "actual"),
    );
  }
  return ctx.saveClass({ folder: FOLDER, name: NAMES.mixProbe, parentClass: "Actor", graph: classGraph({ actorDefaults: { eventTick: "disabled" }, nodes, edges }) });
}

// ---------------------------------------------------------------------------
// Asset writers

async function createChannel(ctx: FeatureTestContext, name: string, payload: AudioChannelPayload): Promise<string> {
  return (await ctx.createAsset("AudioChannel", FOLDER, name, { payload: record(payload) })).guid;
}

async function createAttenuation(ctx: FeatureTestContext, name: string, payload: SoundAttenuationPayload): Promise<string> {
  return (await ctx.createAsset("SoundAttenuation", FOLDER, name, { payload: record(payload) })).guid;
}

/**
 * Import the first present CC0 slot file as `<name>.<ext>` (the importer
 * writes the current Audio version and the `source` chunk), then save the
 * routing, attenuation, loop and volume through the Audio editor's document
 * path. Returns null, writing nothing, when the slot is empty.
 */
async function importOptionalAudio(
  ctx: FeatureTestContext,
  candidates: readonly string[],
  name: string,
  overrides: Pick<AudioPayload, "playbackMode" | "loop" | "volume" | "audioChannelGuid" | "soundAttenuationGuid">,
): Promise<string | null> {
  const source = await ctx.host.loadOptional(candidates);
  if (!source) return null;
  const extension = source.path.slice(source.path.lastIndexOf(".") + 1).toLowerCase();
  const created = await ctx.importFile(FOLDER, `${name}.${extension}`, source.bytes);
  const audio = created.find((asset) => asset.header.type === "Audio");
  if (!audio) throw new Error(`FeatureTest could not import ${source.path} as Audio.`);
  const payload: AudioPayload = { ...normalizeAudioPayload(audio.header.payload), ...overrides };
  await ctx.host.saveDocument("audio", audio.path, record(payload));
  return audio.header.guid;
}

function record(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Actors

const PRIMITIVE_SIZE = 1.5;

/** Small speaker mesh plus an Audio Component that plays on start. */
function emitter(
  id: string,
  name: string,
  position: Vec3,
  kind: "cylinder" | "sphere",
  materialGuid: string | null,
  audio: { audioAssetGuid: string | null; loop: boolean; volume: number },
): SerializedActor {
  const size = 0.6 / PRIMITIVE_SIZE;
  return actor(id, name, tf(position), [
    { ...meshComp(`${id}-mesh`, kind, { materialGuid }), transform: tf([0, 0, 0], { scale: [size, size, size] }) },
    comp(`${id}-audio`, "AudioComponent", { ...audio, playOnStart: true }),
  ]);
}

/** Static box `size` meters across (the primitive box is 1.5 m). */
function wall(id: string, name: string, position: Vec3, size: Vec3, materialGuid: string | null): SerializedActor {
  const scale: Vec3 = [size[0] / PRIMITIVE_SIZE, size[1] / PRIMITIVE_SIZE, size[2] / PRIMITIVE_SIZE];
  return actor(id, name, tf(position, { scale }), [meshComp(`${id}-mesh`, "box", { materialGuid })]);
}

function caption(id: string, name: string, position: Vec3, text: string, fontAssetGuid: string | null): SerializedActor {
  return actor(id, name, tf(position), [
    comp(`${id}-text`, "Text3DComponent", {
      text,
      size: m(0.45),
      color: [0.9, 0.9, 0.95],
      alignment: "center",
      fontAssetGuid,
    }),
  ]);
}

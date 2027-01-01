import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const audio = vi.hoisted(() => {
  class Context extends EventTarget {
    state = "suspended";
    currentTime = 0;
    resume = vi.fn(async () => { this.setState("running"); });
    suspend = vi.fn(async () => { this.setState("suspended"); });
    setState(state: string) {
      this.state = state;
      this.dispatchEvent(new Event("statechange"));
    }
    createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }));
    createBiquadFilter = vi.fn(() => ({ type: "", frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }));
  }
  const context = new Context();
  const spatialProperty = () => ({
    position: { set: vi.fn() }, rotationQuaternion: { set: vi.fn() }, orientation: { set: vi.fn() }, update: vi.fn(),
  });
  const engine = { _audioContext: context, mainOut: { _inNode: { connect: vi.fn() } },
    unlockAsync: vi.fn(async () => {}), dispose: vi.fn(), listener: spatialProperty(),
    get state() { return context.state; } };
  const sound = () => ({
    play: vi.fn(), stop: vi.fn(), dispose: vi.fn(), pause: vi.fn(), resume: vi.fn(),
    setVolume: vi.fn(), volume: 1, _outNode: { connect: vi.fn() }, onEndedObservable: { addOnce: vi.fn() },
    spatial: spatialProperty(),
  });
  return { Context, context, engine, sound,
    createEngine: vi.fn(async () => engine),
    createBus: vi.fn(async () => ({ dispose: vi.fn() })),
    createBuffer: vi.fn(async (source: ArrayBuffer) => ({ length: source.byteLength, channelCount: 1 })),
    createSound: vi.fn<(...args: unknown[]) => Promise<ReturnType<typeof sound>>>(async () => sound()),
    createStreamingSound: vi.fn<(...args: unknown[]) => Promise<ReturnType<typeof sound>>>(async () => sound()),
  };
});
vi.mock("@babylonjs/core/AudioV2", () => ({
  CreateAudioEngineAsync: audio.createEngine,
  CreateAudioBusAsync: audio.createBus,
  CreateSoundBufferAsync: audio.createBuffer,
  CreateSoundAsync: audio.createSound,
  CreateStreamingSoundAsync: audio.createStreamingSound,
  SoundState: { Stopped: 1, Starting: 2, Started: 3, FailedToStart: 4, Paused: 5 },
}));
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { BUILT_IN_FALLOFF_CURVES, createDefaultAudioPayload } from "@haptic/assets";
import { AudioService } from "./audio-service";
import { BabylonAudioPlaybackBackend } from "./babylon-audio-backend";
import { NativePreparationScheduler } from "./native-preparation";

const request = { voiceId: "voice", assetGuid: "audio", source: new Uint8Array([1]), gain: 1, loop: false, reverbSend: false };

describe("Babylon audio backend lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("AudioContext", audio.Context);
    audio.context.state = "suspended";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("resumes WebKit's interrupted audio context", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.warmAsync();
    expect(audio.createEngine).toHaveBeenCalledWith(expect.objectContaining({ resumeOnPause: false }));
    audio.context.state = "interrupted";
    backend.resumeContext();
    expect(audio.context.state).toBe("running");
    backend.dispose();
  });

  it("recovers the context even when live voices support pause and resume", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play(request);
    backend.setPaused(true);
    audio.context.state = "interrupted";
    backend.setPaused(false);
    expect(audio.context.state).toBe("running");
    backend.dispose();
  });

  it("sets the level a voice was given while it was held at once as it goes on, since a ramp over a silent node is lost", async () => {
    audio.context.state = "running";
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play(request);
    const sound = await audio.createSound.mock.results[0]!.value as ReturnType<typeof audio.sound>;
    for (const hold of [(held: boolean) => backend.setVoicePaused("voice", held), (held: boolean) => backend.setPaused(held)]) {
      hold(true);
      backend.setVoiceGain("voice", 0.5);
      backend.setVoiceAttenuation("voice", 0.5);
      sound.setVolume.mockClear();
      sound.resume.mockClear();
      hold(false);
      expect(sound.setVolume.mock.calls).toEqual([[0.25, { shape: "none" }]]);
      expect(sound.setVolume.mock.invocationCallOrder[0]).toBeLessThan(sound.resume.mock.invocationCallOrder[0]!);
    }
    backend.dispose();
  });

  it("starts a voice made while the context does not run at the level it was given since", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play(request);
    const sound = await audio.createSound.mock.results[0]!.value as ReturnType<typeof audio.sound>;
    backend.setVoiceGain("voice", 0.25);
    sound.setVolume.mockClear();
    backend.resumeContext();
    await vi.waitFor(() => expect(sound.play).toHaveBeenCalledOnce());
    expect(sound.setVolume.mock.calls).toEqual([[0.25, { shape: "none" }]]);
    expect(sound.setVolume.mock.invocationCallOrder[0]).toBeLessThan(sound.play.mock.invocationCallOrder[0]!);
    backend.dispose();
  });

  it("holds a game-paused voice through a whole-backend resume, and pauses a held voice that starts", async () => {
    audio.context.state = "running";
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, voiceId: "music" });
    await backend.play({ ...request, voiceId: "menu" });
    const [music, menu] = await Promise.all(audio.createSound.mock.results.map((result) => result.value)) as ReturnType<typeof audio.sound>[];
    backend.setVoicePaused("music", true);
    expect(music!.pause).toHaveBeenCalledTimes(1);
    expect(menu!.pause).not.toHaveBeenCalled();
    backend.setPaused(true);
    backend.setPaused(false);
    expect(music!.resume).not.toHaveBeenCalled();
    expect(menu!.resume).toHaveBeenCalledTimes(1);
    backend.setVoicePaused("music", false);
    expect(music!.resume).toHaveBeenCalledTimes(1);
    backend.setVoicePaused("late", true);
    await backend.play({ ...request, voiceId: "late" });
    const late = await audio.createSound.mock.results[2]!.value as ReturnType<typeof audio.sound>;
    expect(late.pause).toHaveBeenCalledTimes(1);
    backend.dispose();
  });

  it("plays a decoded WAV just below the size that imports as Streamed, within the default budgets", async () => {
    const wav = new Uint8Array(5 * 1024 * 1024 - 1);
    const view = new DataView(wav.buffer);
    wav.set(new TextEncoder().encode("RIFF....WAVEfmt "));
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, 44_100, true);
    view.setUint32(28, 176_400, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    wav.set(new TextEncoder().encode("data"), 36);
    view.setUint32(40, wav.byteLength - 44, true);
    const diagnostics: string[] = [];
    const service = new AudioService({ backend: new BabylonAudioPlaybackBackend(), preparation: new NativePreparationScheduler(),
      onDiagnostic: ({ message }) => diagnostics.push(message) });
    service.setLibrary({ mixerGuid: null, mixers: new Map(), channels: new Map(), attenuations: new Map(),
      audio: new Map([["ambience", createDefaultAudioPayload()]]) });
    service.setSourceBytes("ambience", wav);
    try {
      await service.unlockAsync();
      service.handleCommand({ type: "playSound", assetGuid: "ambience", volume: 1, frameId: 1 });
      await service.flush();
      expect(diagnostics).toEqual([]);
      expect(audio.createSound).toHaveBeenCalledOnce();
    } finally { service.dispose(); }
  });

  it("uses each selected clip's bytes rather than reusing the first preview buffer", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, clipChunkId: "first" });
    await backend.play({ ...request, clipChunkId: "second", source: new Uint8Array([2]) });
    expect(audio.createBuffer).toHaveBeenCalledTimes(2);
    expect(new Uint8Array(audio.createBuffer.mock.calls[1]![0] as ArrayBuffer)).toEqual(new Uint8Array([2]));
    backend.dispose();
  });

  it("muffles a voice by lowering its dry level while the lowpass send keeps the low band", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, gain: 0.8 });
    const sound = await (audio.createSound.mock.results[0]!.value as Promise<ReturnType<typeof audio.sound>>);
    backend.setVoiceMuffle(request.voiceId, 0.5);
    const send = audio.context.createGain.mock.results[0]!.value as { gain: { value: number } };
    // Dry 0.4 plus the lowpassed 0.4 keeps the low band at the requested 0.8.
    expect(sound.volume).toBeCloseTo(0.4);
    expect(send.gain.value).toBeCloseTo(1);
    backend.setVoiceGain(request.voiceId, 0.6);
    expect(sound.volume).toBeCloseTo(0.3);
    backend.setVoiceMuffle(request.voiceId, 0);
    expect(sound.volume).toBeCloseTo(0.6);
    expect(send.gain.value).toBe(0);
    backend.dispose();
  });

  it("leaves distance falloff to the service's gain, so the panner only pans", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const spatial = {
      enabled: true, innerRadius: 2, maxRadius: 20, curve: BUILT_IN_FALLOFF_CURVES.inverse,
      spatialisation: "hrtf" as const, cone: null,
    };
    expect(backend.setVoiceAttenuation(request.voiceId, 0.5)).toBe(false);
    await backend.play({ ...request, gain: 0.8, attenuation: 0.25, spatial });
    const sound = await (audio.createSound.mock.results[0]!.value as Promise<ReturnType<typeof audio.sound>>);
    // With rolloff 0 every Web Audio distance model is 1 at any distance; Max Radius and the curve are the service's.
    expect(audio.createSound.mock.calls[0]![2]).toEqual(expect.objectContaining({
      volume: 0.2, spatialEnabled: true, spatialRolloffFactor: 0, spatialPanningModel: "HRTF",
    }));
    expect(audio.createSound.mock.calls[0]![2]).not.toHaveProperty("spatialMaxDistance");
    expect(backend.setVoiceAttenuation(request.voiceId, 0)).toBe(true);
    expect(sound.volume).toBe(0);
    backend.setVoiceAttenuation(request.voiceId, 0.5);
    backend.setVoiceMuffle(request.voiceId, 0.5);
    // Gain × distance gain × the muffle's dry share.
    expect(sound.volume).toBeCloseTo(0.2);
    backend.setVoiceGain(request.voiceId, 0.4);
    expect(sound.volume).toBeCloseTo(0.1);
    // A distance gain that is not a number is silence, never full volume.
    backend.setVoiceMuffle(request.voiceId, 0);
    backend.setVoiceAttenuation(request.voiceId, Number.NaN);
    expect(sound.volume).toBe(0);
    backend.dispose();
  });

  it.each([
    // An actor faces its +Z, so a yaw of 90 degrees faces +X and a pitch of 90 degrees faces down.
    // Web Audio's space is mirrored in Z: straight ahead is -Z there.
    ["no rotation", {}, [0, 0, -1]],
    ["yaw 90", { qx: 0, qy: Math.SQRT1_2, qz: 0, qw: Math.SQRT1_2 }, [1, 0, 0]],
    ["pitch 90", { qx: Math.SQRT1_2, qy: 0, qz: 0, qw: Math.SQRT1_2 }, [0, -1, 0]],
    ["roll 90", { qx: 0, qy: 0, qz: Math.SQRT1_2, qw: Math.SQRT1_2 }, [0, 0, -1]],
  ])("starts a spatial voice at its pose, its cone aimed along the actor's forward: %s", async (_name, rotation, facing) => {
    const backend = new BabylonAudioPlaybackBackend();
    const spatial = {
      enabled: true, innerRadius: 2, maxRadius: 20, curve: BUILT_IN_FALLOFF_CURVES.natural,
      spatialisation: "equalPower" as const, cone: null,
    };
    await backend.play({ ...request, spatial, pose: { x: 4, y: 5, z: 6, ...rotation } });
    const options = audio.createSound.mock.calls[0]![2] as Record<"spatialPosition" | "spatialOrientation", { x: number; y: number; z: number }>;
    expect([options.spatialPosition.x, options.spatialPosition.y, options.spatialPosition.z]).toEqual([4, 5, -6]);
    const { x, y, z } = options.spatialOrientation;
    [x, y, z].forEach((value, axis) => expect(value).toBeCloseTo(facing[axis]!));
    // AudioV2 would aim a rotation along its +X instead.
    expect(options).not.toHaveProperty("spatialRotationQuaternion");
    backend.dispose();
  });

  it("applies a live voice's new spatialisation and cone, and a removed cone as a full circle", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const spatial = {
      enabled: true, innerRadius: 2, maxRadius: 20, curve: BUILT_IN_FALLOFF_CURVES.natural,
      spatialisation: "equalPower" as const, cone: null,
    };
    expect(backend.setVoiceSpatial("emitter", spatial)).toBe(false);
    await backend.play({ ...request, voiceId: "emitter", spatial });
    await backend.play({ ...request, voiceId: "music" });
    const [emitter] = await Promise.all(audio.createSound.mock.results.map((result) => result.value)) as Array<ReturnType<typeof audio.sound> & { spatial: Record<string, unknown> }>;
    expect(backend.setVoiceSpatial("emitter", { ...spatial, spatialisation: "hrtf", cone: { innerAngle: 90, outerAngle: 180, outerGain: 0.25 } })).toBe(true);
    expect(emitter!.spatial).toMatchObject({ panningModel: "HRTF", coneInnerAngle: Math.PI / 2, coneOuterAngle: Math.PI, coneOuterVolume: 0.25 });
    expect(emitter!.spatial.update).toHaveBeenCalled();
    backend.setVoiceSpatial("emitter", spatial);
    expect(emitter!.spatial).toMatchObject({ panningModel: "equalpower", coneInnerAngle: 2 * Math.PI, coneOuterAngle: 2 * Math.PI });
    // A non-spatial voice has no panner to change.
    expect(backend.setVoiceSpatial("music", spatial)).toBe(false);
    backend.dispose();
  });

  it("runs no per-voice update loop: each pose write pushes itself, and non-spatial voices get no panner", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const spatial = {
      enabled: true, innerRadius: 2, maxRadius: 20, curve: BUILT_IN_FALLOFF_CURVES.linear,
      spatialisation: "equalPower" as const, cone: null,
    };
    await backend.play({ ...request, voiceId: "emitter", spatial });
    await backend.play({ ...request, voiceId: "music" });
    expect(audio.createEngine).toHaveBeenCalledWith(expect.objectContaining({ listenerAutoUpdate: false }));
    const [emitterOptions, musicOptions] = audio.createSound.mock.calls.map((call) => call[2] as Record<string, unknown>);
    expect(emitterOptions).toEqual(expect.objectContaining({ spatialEnabled: true, spatialAutoUpdate: false }));
    // Any spatial option would give the music a panner (and an update loop).
    expect(Object.keys(musicOptions!).filter((key) => key.startsWith("spatial"))).toEqual([]);

    const [emitter, music] = await Promise.all(audio.createSound.mock.results.map((result) => result.value)) as ReturnType<typeof audio.sound>[];
    expect(backend.setVoicePose("emitter", { x: 1, y: 2, z: 3, qx: 0, qy: 1, qz: 0, qw: 0 })).toBe(true);
    expect(emitter!.spatial.position.set).toHaveBeenCalledWith(1, 2, -3);
    // Turned half round, the actor's forward and its cone point along the engine's -Z.
    expect(emitter!.spatial.orientation.set).toHaveBeenCalledWith(0, 0, 1);
    expect(emitter!.spatial.rotationQuaternion.set).not.toHaveBeenCalled();
    expect(emitter!.spatial.update).toHaveBeenCalledOnce();
    expect(emitter!.spatial.update.mock.invocationCallOrder[0]).toBeGreaterThan(
      emitter!.spatial.orientation.set.mock.invocationCallOrder[0]!,
    );
    expect(backend.setVoicePose("music", { x: 1, y: 2, z: 3 })).toBe(false);
    expect(music!.spatial.position.set).not.toHaveBeenCalled();

    expect(backend.setListenerPose({ x: 4, y: 5, z: 6 })).toBe(true);
    expect(audio.engine.listener.position.set).toHaveBeenCalledWith(4, 5, -6);
    expect(audio.engine.listener.update).toHaveBeenCalledOnce();
    backend.dispose();
  });

  it("keeps what is ahead of the listener ahead of it in Web Audio's right-handed space", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const spatial = {
      enabled: true, innerRadius: 2, maxRadius: 20, curve: BUILT_IN_FALLOFF_CURVES.natural,
      spatialisation: "hrtf" as const, cone: null,
    };
    // The camera is turned to face +X and rolled a little; the speaker stands 10 units ahead of it.
    const camera = new Quaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2).multiply(new Quaternion(0, 0, Math.sin(0.1), Math.cos(0.1)));
    await backend.play({ ...request, voiceId: "speaker", spatial, pose: { x: 17, y: 2, z: 3 } });
    backend.setListenerPose({ x: 7, y: 2, z: 3, qx: camera.x, qy: camera.y, qz: camera.z, qw: camera.w });
    const { spatialPosition } = audio.createSound.mock.calls[0]![2] as { spatialPosition: Vector3 };
    const position = new Vector3(...audio.engine.listener.position.set.mock.calls[0]! as [number, number, number]);
    const rotation = new Quaternion(...audio.engine.listener.rotationQuaternion.set.mock.calls[0]! as [number, number, number, number]);
    // As AudioV2's listener derives them: Web Audio's forward is -Z and its right is forward × up.
    const forward = new Vector3(0, 0, -1).applyRotationQuaternion(rotation);
    const right = new Vector3(1, 0, 0).applyRotationQuaternion(rotation);
    const toSpeaker = spatialPosition.subtract(position);
    expect(Vector3.Dot(toSpeaker, forward)).toBeCloseTo(10);
    expect(Vector3.Dot(toSpeaker, right)).toBeCloseTo(0);
    backend.dispose();
  });

  it("reports whether a pose, rate, muffle, listener or reverb write had something to land on", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    // No engine and no voice yet: nothing is held, so the service must offer the value again.
    expect(backend.setReverbProfile({ wet: 0.5, decay: 0.4, damping: 0.5 })).toBe(false);
    expect(backend.setListenerPose({ x: 1, y: 2, z: 3 })).toBe(false);
    expect(backend.setVoiceMuffle(request.voiceId, 0.5)).toBe(false);
    expect(backend.setVoicePlaybackRate(request.voiceId, 2)).toBe(false);
    expect(backend.setVoicePose(request.voiceId, { x: 1, y: 2, z: 3 })).toBe(false);
    await backend.play(request);
    const sound = await (audio.createSound.mock.results[0]!.value as Promise<ReturnType<typeof audio.sound> & { playbackRate?: number }>);
    expect(backend.setVoicePlaybackRate(request.voiceId, 2)).toBe(true);
    expect(sound.playbackRate).toBe(2);
    expect(backend.setVoiceMuffle(request.voiceId, 0.5)).toBe(true);
    expect(sound.volume).toBeCloseTo(0.5);
    expect(backend.setReverbProfile({ wet: 0.5, decay: 0.4, damping: 0.5 })).toBe(true);
    expect(backend.setVoiceMuffle("other", 0.5)).toBe(false);
    backend.dispose();
  });

  it("does not start a sound when Stop arrives during native sound creation", async () => {
    let finish!: (sound: ReturnType<typeof audio.sound>) => void;
    audio.createSound.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const backend = new BabylonAudioPlaybackBackend();
    const playing = backend.play(request);
    await vi.waitFor(() => expect(audio.createSound).toHaveBeenCalled());
    backend.stop(request.voiceId);
    const sound = audio.sound();
    finish(sound);
    await playing;
    expect(sound.play).not.toHaveBeenCalled();
    expect(sound.dispose).toHaveBeenCalledOnce();
    backend.dispose();
  });

  it("starts a stopped voice unpaused when its id plays again", async () => {
    audio.context.state = "running";
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, voiceId: "music" });
    backend.setVoicePaused("music", true);
    backend.stop("music");
    await backend.play({ ...request, voiceId: "music" });
    const replayed = await audio.createSound.mock.results[1]!.value as ReturnType<typeof audio.sound>;
    expect(replayed.play).toHaveBeenCalledOnce();
    expect(replayed.pause).not.toHaveBeenCalled();
    backend.dispose();
  });

  it("forgets a voice whose sound could not be made, and every paused voice on dispose", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const held = backend as unknown as { pendingVoices: Map<string, symbol>; pausedVoices: Set<string> };
    audio.createBuffer.mockRejectedValueOnce(new Error("undecodable"));
    await expect(backend.play({ ...request, voiceId: "broken" })).rejects.toThrow("undecodable");
    audio.createSound.mockRejectedValueOnce(new Error("no sound"));
    await expect(backend.play({ ...request, voiceId: "silent", assetGuid: "other" })).rejects.toThrow("no sound");
    expect([...held.pendingVoices.keys()]).toEqual([]);
    backend.setVoicePaused("later", true);
    backend.dispose();
    expect([...held.pausedVoices]).toEqual([]);
  });

  it("streams without decoding PCM, sets playbackRate on the media element, and releases WebKit decoder state on stop", async () => {
    const createdElements: Array<{
      crossOrigin: string;
      loop: boolean;
      preload: string;
      src: string;
      playbackRate: number;
      preservesPitch: boolean;
      pause: ReturnType<typeof vi.fn>;
      removeAttribute: ReturnType<typeof vi.fn>;
      load: ReturnType<typeof vi.fn>;
    }> = [];
    class FakeAudioElement {
      crossOrigin = "";
      loop = false;
      preload = "";
      src = "";
      playbackRate = 1;
      preservesPitch = true;
      pause = vi.fn();
      removeAttribute = vi.fn((name: string) => { if (name === "src") this.src = ""; });
      load = vi.fn();
      constructor() { createdElements.push(this); }
    }
    vi.stubGlobal("Audio", FakeAudioElement);

    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({
      ...request,
      voiceId: "bgm",
      playbackMode: "streamed",
      sourceUrl: "https://game.example/assets/stream-0.mp3",
      loop: true,
    });
    expect(audio.createBuffer).not.toHaveBeenCalled();
    expect(audio.createSound).not.toHaveBeenCalled();
    expect(audio.createStreamingSound).toHaveBeenCalledOnce();
    const element = createdElements[0]!;
    expect(element.src).toBe("https://game.example/assets/stream-0.mp3");
    expect(element.crossOrigin).toBe("anonymous");
    expect(element.loop).toBe(true);
    expect(audio.createStreamingSound.mock.calls[0]![1]).toBe(element);

    expect(backend.setVoicePlaybackRate("bgm", 1.25)).toBe(true);
    expect(element.preservesPitch).toBe(false);
    expect(element.playbackRate).toBe(1.25);

    const sound = await (audio.createStreamingSound.mock.results[0]!.value as Promise<ReturnType<typeof audio.sound>>);
    expect(backend.setVoiceMuffle("bgm", 0.5)).toBe(true);
    expect(sound.volume).toBeCloseTo(0.5);

    backend.stop("bgm");
    expect(sound.stop).toHaveBeenCalledOnce();
    expect(sound.dispose).toHaveBeenCalledOnce();
    expect(element.pause).toHaveBeenCalledOnce();
    expect(element.removeAttribute).toHaveBeenCalledWith("src");
    expect(element.load).toHaveBeenCalledOnce();
    backend.dispose();
  });

  it("keeps a streamed voice's rate within what a media element takes, which throws past it", async () => {
    const rates: number[] = [];
    vi.stubGlobal("Audio", class extends EventTarget {
      crossOrigin = ""; loop = false; preload = ""; src = "";
      pause = vi.fn(); removeAttribute = vi.fn(); load = vi.fn();
      // Chromium's range.
      set playbackRate(rate: number) {
        if (rate < 0.0625 || rate > 16) throw new DOMException("The provided playback rate is not in the supported playback range.", "NotSupportedError");
        rates.push(rate);
      }
    });
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, voiceId: "engine", playbackMode: "streamed", sourceUrl: "https://game.example/a.mp3" });
    // An asset at a quarter pitch, played at a quarter, whose Doppler shift takes a quarter again; and four times each.
    for (const rate of [0.25 ** 3, 4 ** 3, 2]) expect(backend.setVoicePlaybackRate("engine", rate)).toBe(true);
    expect(rates).toEqual([0.0625, 16, 2]);
    backend.dispose();
  });

  it("releases a streamed media element and owned Blob URL when Stop arrives during creation", async () => {
    const createdElements: Array<{ pause: ReturnType<typeof vi.fn>; removeAttribute: ReturnType<typeof vi.fn>; load: ReturnType<typeof vi.fn>; src: string }> = [];
    class FakeAudioElement {
      crossOrigin = "";
      loop = false;
      preload = "";
      src = "";
      pause = vi.fn();
      removeAttribute = vi.fn((name: string) => { if (name === "src") this.src = ""; });
      load = vi.fn();
      constructor() { createdElements.push(this); }
    }
    vi.stubGlobal("Audio", FakeAudioElement);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:owned-stream");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let finish!: (sound: ReturnType<typeof audio.sound>) => void;
    audio.createStreamingSound.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));

    const backend = new BabylonAudioPlaybackBackend();
    const playing = backend.play({
      ...request,
      voiceId: "bgm",
      playbackMode: "streamed",
      source: new Uint8Array([0x49, 0x44, 0x33, 0x04]),
    });
    await vi.waitFor(() => expect(audio.createStreamingSound).toHaveBeenCalled());
    backend.stop("bgm");
    // Released at once, not when (or if) the element becomes playable.
    expect(createdElements[0]!.load).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:owned-stream");
    const sound = audio.sound();
    finish(sound);
    await playing;
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(sound.play).not.toHaveBeenCalled();
    expect(sound.dispose).toHaveBeenCalledOnce();
    expect(createdElements[0]!.removeAttribute).toHaveBeenCalledWith("src");
    expect(createdElements[0]!.load).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:owned-stream");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    backend.dispose();
  });

  it("holds a voice made while the context is not running and starts it when the context runs", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, voiceId: "hit" });
    const hit = await audio.createSound.mock.results[0]!.value as ReturnType<typeof audio.sound>;
    // AudioV2 would stop a one-shot played now and mark it failed: it would never start or end.
    expect(hit.play).not.toHaveBeenCalled();
    // A pause while held does not touch the sound, so its later play() is a real start.
    backend.setPaused(true);
    backend.setPaused(false);
    expect(hit.pause).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(hit.play).toHaveBeenCalledOnce());
    backend.setPaused(true);
    expect(hit.pause).toHaveBeenCalledOnce();
    backend.dispose();
  });

  it("resumes a paused voice only once an interrupted context runs, and never one paused again first", async () => {
    audio.context.state = "running";
    const backend = new BabylonAudioPlaybackBackend();
    const resumedIn: string[][] = [];
    for (const voiceId of ["hit", "menu", "music", "stopped"]) {
      await backend.play({ ...request, voiceId });
      const sound = await audio.createSound.mock.results.at(-1)!.value as ReturnType<typeof audio.sound>;
      sound.resume.mockImplementation(() => { resumedIn.push([voiceId, audio.context.state]); });
    }
    backend.setPaused(true);
    // The OS interrupts the context, and the app returns before it can run again.
    audio.context.state = "interrupted";
    audio.context.resume.mockImplementation(async () => {});
    backend.setPaused(false);
    backend.setVoicePaused("menu", true);
    backend.setVoicePaused("menu", false);
    backend.setVoicePaused("music", true);
    backend.stop("stopped");
    // AudioV2 loses a resume here: a decoded one-shot never plays or ends, a streamed one ends at once.
    expect(resumedIn).toEqual([]);
    audio.context.setState("running");
    expect(resumedIn).toEqual([["hit", "running"], ["menu", "running"]]);
    // A later state change resumes nothing twice.
    audio.context.setState("suspended");
    audio.context.setState("running");
    expect(resumedIn).toHaveLength(2);
    audio.context.resume.mockImplementation(async () => { audio.context.setState("running"); });
    backend.dispose();
  });

  it("resumes a pitched or looped sound where it stopped, not after the seconds it played", async () => {
    // Stands in for AudioV2's sound: `currentTime` counts seconds played, whatever the pitch, until it is set.
    const pausable = (duration: number, loop: boolean) => {
      const instance = { state: 3, onStateChangedObservable: { add: vi.fn() }, play: vi.fn() };
      const made = { ...audio.sound(), currentTime: -1, loop, buffer: { duration }, _getNewestInstance: () => instance };
      made.pause.mockImplementation(() => { instance.state = 5; });
      made.resume.mockImplementation(() => { instance.state = 3; });
      return made;
    };
    const elements: Array<{ currentTime: number }> = [];
    vi.stubGlobal("Audio", class extends EventTarget {
      crossOrigin = ""; loop = false; preload = ""; src = ""; currentTime = 0;
      pause = vi.fn(); removeAttribute = vi.fn(); load = vi.fn();
      constructor() { super(); elements.push(this); }
    });
    const [hit, hum, music] = [pausable(10, false), pausable(3, true), pausable(60, true)];
    audio.createSound.mockImplementationOnce(async () => hit).mockImplementationOnce(async () => hum);
    audio.createStreamingSound.mockImplementationOnce(async () => music);
    audio.context.state = "running";
    audio.context.currentTime = 100;
    const backend = new BabylonAudioPlaybackBackend();
    await backend.play({ ...request, voiceId: "hit" });
    await backend.play({ ...request, voiceId: "hum", loop: true });
    await backend.play({ ...request, voiceId: "music", loop: true, playbackMode: "streamed", sourceUrl: "https://game.example/a.mp3" });
    backend.setVoicePlaybackRate("hit", 2);
    backend.setVoicePlaybackRate("hum", 0.5);
    audio.context.currentTime = 102;
    backend.setVoicePlaybackRate("hum", 4);
    audio.context.currentTime = 103;
    // The media element knows its own place: 30 s into the second pass of the music.
    elements[0]!.currentTime = 30;
    backend.setPaused(true);
    audio.context.currentTime = 150;
    backend.setPaused(false);
    // 3 s at double speed; 2 s at half and 1 s at four times speed is 5 s, 2 s into the loop's second pass.
    expect([hit.currentTime, hum.currentTime, music.currentTime]).toEqual([6, 2, 30]);
    audio.context.currentTime = 151;
    backend.setVoicePaused("hit", true);
    backend.setVoicePaused("hit", false);
    expect(hit.currentTime).toBe(8);
    audio.context.currentTime = 0;
    backend.dispose();
  });

  it("reports the end only of a voice that started", async () => {
    const backend = new BabylonAudioPlaybackBackend();
    const ended: string[] = [];
    backend.onVoiceEnded = (voiceId) => ended.push(voiceId);
    await backend.play({ ...request, voiceId: "held" });
    const held = await audio.createSound.mock.results[0]!.value as ReturnType<typeof audio.sound>;
    // AudioV2 notifies an end for a sound it stopped without starting.
    (held.onEndedObservable.addOnce.mock.calls[0]![0] as () => void)();
    expect(ended).toEqual([]);
    audio.context.setState("running");
    await backend.play({ ...request, voiceId: "played" });
    const played = await audio.createSound.mock.results[1]!.value as ReturnType<typeof audio.sound>;
    (played.onEndedObservable.addOnce.mock.calls[0]![0] as () => void)();
    expect(ended).toEqual(["played"]);
    backend.dispose();
  });

  it("retries a streamed voice whose element play was refused on the next gesture", async () => {
    class FakeAudioElement extends EventTarget {
      crossOrigin = ""; loop = false; preload = ""; src = "";
      pause = vi.fn(); removeAttribute = vi.fn(); load = vi.fn();
    }
    const elements: FakeAudioElement[] = [];
    vi.stubGlobal("Audio", class extends FakeAudioElement { constructor() { super(); elements.push(this); } });
    const listeners: Array<() => void> = [];
    const instance = { state: 3, onStateChangedObservable: { add: (callback: () => void) => listeners.push(callback) }, play: vi.fn() };
    audio.createStreamingSound.mockImplementationOnce(async () => ({ ...audio.sound(), _getNewestInstance: () => instance }));
    audio.context.state = "running";
    const backend = new BabylonAudioPlaybackBackend();
    const blocked: Array<[string, boolean]> = [];
    backend.onVoiceBlocked = (voiceId, value) => blocked.push([voiceId, value]);
    await backend.play({ ...request, voiceId: "bgm", playbackMode: "streamed", sourceUrl: "https://game.example/a.mp3" });
    // The element's play() rejects (autoplay policy): AudioV2 marks only the instance failed.
    instance.state = 4;
    for (const listener of listeners) listener();
    expect(blocked).toEqual([["bgm", true]]);
    backend.resumeFromGesture();
    expect(instance.play).toHaveBeenCalledOnce();
    instance.state = 3;
    elements[0]!.dispatchEvent(new Event("playing"));
    expect(blocked).toEqual([["bgm", true], ["bgm", false]]);
    // Started now: a later gesture retries nothing.
    backend.resumeFromGesture();
    expect(instance.play).toHaveBeenCalledOnce();
    backend.dispose();
  });

  it("disposes an engine that finishes creating after the preview closes", async () => {
    let finish!: (engine: typeof audio.engine) => void;
    audio.createEngine.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const backend = new BabylonAudioPlaybackBackend();
    const warming = backend.warmAsync();
    const rejected = expect(warming).rejects.toThrow(/disposed/i);
    backend.dispose();
    finish(audio.engine);
    await rejected;
    expect(audio.engine.dispose).toHaveBeenCalledOnce();
  });
});

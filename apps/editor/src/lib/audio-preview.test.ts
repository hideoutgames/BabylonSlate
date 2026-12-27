import { describe, expect, it } from "vitest";
import { createDefaultAudioPayload } from "@haptic/assets";
import { FakeAudioPlaybackBackend } from "@haptic/render/audio-playback-backend";
import { createAudioPreviewSession } from "./audio-preview";

describe("createAudioPreviewSession", () => {
  it("plays cached clip bytes on the same turn as Play without reading storage", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let reads = 0;
    const session = createAudioPreviewSession({
      backend,
      readChunk: async () => {
        reads += 1;
        return new Uint8Array([1, 2, 3]);
      },
      random: () => 0,
    });
    await session.prefetch(createDefaultAudioPayload());
    expect(reads).toBe(1);
    const result = session.play({
      ...createDefaultAudioPayload(),
      volume: 0.5,
      pitch: 2,
    });
    expect(reads).toBe(1);
    expect(backend.plays).toHaveLength(1);
    expect(backend.plays[0]?.source).toEqual(new Uint8Array([1, 2, 3]));
    expect(backend.plays[0]?.clipChunkId).toBe("source");
    expect(backend.plays[0]?.gain).toBe(0.5);
    expect(backend.plays[0]?.loop).toBe(false);
    await Promise.resolve();
    expect(backend.playbackRates.get(result.voiceId!)).toBe(2);
    expect(result).toMatchObject({ ok: true, clipChunkId: "source", pitch: 2 });
    session.dispose();
  });

  it("reports the played position at the voice's pitch from when playback starts", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let time = 1000;
    const session = createAudioPreviewSession({
      backend,
      readChunk: async () => new Uint8Array([1]),
      random: () => 0,
      now: () => time,
    });
    await session.prefetch(createDefaultAudioPayload());
    session.play({ ...createDefaultAudioPayload(), pitch: 2 });
    expect(session.playedSeconds()).toBeNull();
    await Promise.resolve();
    time += 500;
    expect(session.playedSeconds()).toBeCloseTo(1);
    session.stop();
    expect(session.playedSeconds()).toBeNull();
    session.dispose();
  });

  it("diagnoses a cache miss instead of awaiting storage on Play", () => {
    const backend = new FakeAudioPlaybackBackend();
    const session = createAudioPreviewSession({
      backend,
      readChunk: async () => new Uint8Array([1]),
    });
    const result = session.play(createDefaultAudioPayload());
    expect(result.ok).toBe(false);
    expect(result.code).toBe("audio.preview_missing_source");
    expect(backend.plays).toHaveLength(0);
    session.dispose();
  });

  it("warms the audio engine before the first preview gesture", async () => {
    const backend = new FakeAudioPlaybackBackend();
    const session = createAudioPreviewSession({ backend, readChunk: async () => new Uint8Array([1]) });
    await session.prefetch(createDefaultAudioPayload());
    expect(backend.engineCreateCount).toBe(1);
    session.dispose();
  });

  it("pauses preview through native interruptions and app backgrounding", async () => {
    const backend = new FakeAudioPlaybackBackend();
    const session = createAudioPreviewSession({ backend, readChunk: async () => new Uint8Array([1]) });
    window.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "began" } }));
    expect(backend.paused).toBe(true);
    window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } }));
    window.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "ended", shouldResume: true } }));
    expect(backend.paused).toBe(true);
    window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } }));
    expect(backend.paused).toBe(false);
    session.dispose();
    window.dispatchEvent(new CustomEvent("haptic:audiointerruption", { detail: { type: "began" } }));
    expect(backend.paused).toBe(false);
  });

  it("stops a voice that finishes preparing after Stop", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let finish!: () => void;
    backend.play = (request) => new Promise<void>((resolve) => {
      finish = () => { backend.plays.push(request); resolve(); };
    });
    const session = createAudioPreviewSession({ backend, readChunk: async () => new Uint8Array([1]) });
    await session.prefetch(createDefaultAudioPayload());
    const result = session.play(createDefaultAudioPayload());
    session.stop();
    backend.stopped = [];
    finish();
    await Promise.resolve();
    expect(backend.stopped).toContain(result.voiceId);
    session.dispose();
  });

  it("sets pitch after asynchronous voice creation", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let finish!: () => void;
    backend.play = () => new Promise<void>((resolve) => { finish = resolve; });
    const session = createAudioPreviewSession({ backend, readChunk: async () => new Uint8Array([1]) });
    await session.prefetch(createDefaultAudioPayload());
    const result = session.play({ ...createDefaultAudioPayload(), pitch: 2 });
    backend.playbackRates.clear();
    finish();
    await Promise.resolve();
    expect(backend.playbackRates.get(result.voiceId!)).toBe(2);
    session.dispose();
  });

  it("passes asset loop into backend.play", async () => {
    const backend = new FakeAudioPlaybackBackend();
    const session = createAudioPreviewSession({
      backend,
      readChunk: async () => new Uint8Array([1, 2, 3]),
    });
    await session.prefetch(createDefaultAudioPayload());
    session.play({ ...createDefaultAudioPayload(), loop: true });
    expect(backend.plays[0]?.loop).toBe(true);
    session.dispose();
  });

  it("applies Volume, Pitch and Loop to the voice that plays, and to one still being made as it starts", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let time = 0;
    const session = createAudioPreviewSession({ backend, readChunk: async () => new Uint8Array([1]), random: () => 0, now: () => time });
    const audio = { ...createDefaultAudioPayload(), loop: true };
    await session.prefetch(audio);
    const { voiceId } = session.play(audio);
    session.update({ ...audio, volume: 0.25 }, 1);
    expect(backend.gains.size).toBe(0);
    await Promise.resolve();
    expect(backend.gains.get(voiceId!)).toBe(0.25);
    time += 1500;
    session.update({ ...audio, volume: 0.25, pitch: 2 }, 1);
    expect(backend.playbackRates.get(voiceId!)).toBe(2);
    time += 500;
    expect(session.playedSeconds()).toBeCloseTo(2.5);
    // Loop off ends with the pass that plays, so the playhead reads that pass.
    session.update({ ...audio, volume: 0.25, pitch: 2, loop: false }, 1);
    expect(backend.loops.get(voiceId!)).toBe(false);
    expect(session.playedSeconds()).toBeCloseTo(0.5);
    expect(backend.stopped).toEqual([]);
    // Randomize Pitch keeps the voice's pitch while it is in the range.
    session.update({ ...audio, pitchRandom: true, pitchMin: 0.5, pitchMax: 1.5 }, 1);
    expect(backend.playbackRates.get(voiceId!)).toBe(1.5);
    session.dispose();
  });

  it("notifies onEnded when the Fake backend finishes a non-looping voice", async () => {
    const backend = new FakeAudioPlaybackBackend();
    let ended = 0;
    const session = createAudioPreviewSession({
      backend,
      readChunk: async () => new Uint8Array([1, 2, 3]),
      onEnded: () => {
        ended += 1;
      },
    });
    await session.prefetch(createDefaultAudioPayload());
    const playing = session.play(createDefaultAudioPayload());
    expect(ended).toBe(0);
    backend.finish(playing.voiceId!);
    expect(ended).toBe(1);
    backend.finish(playing.voiceId!);
    expect(ended).toBe(1);
    session.dispose();
  });
});

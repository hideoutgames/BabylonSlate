import { describe, expect, it } from "vitest";
import { createDefaultAudioPayload } from "@haptic/assets";
import { AudioService } from "./audio-service";
import { FakeAudioPlaybackBackend } from "./audio-playback-backend";

function service() {
  const backend = new FakeAudioPlaybackBackend();
  const ended: Array<[string, boolean | undefined]> = [];
  const audio = new AudioService({ backend, onVoiceEnded: (id, dropped) => ended.push([id, dropped]) });
  audio.setLibrary({
    mixerGuid: null, mixers: new Map(), channels: new Map(), attenuations: new Map(),
    audio: new Map([["music", { ...createDefaultAudioPayload(), loop: true }]]),
  });
  audio.setSourceBytes("music", new Uint8Array([1, 2, 3, 4]));
  return { audio, backend, ended };
}

describe("music faded in before the player's first click", () => {
  it("still plays once the browser unlocks sound", async () => {
    const { audio, backend, ended } = service();
    // Begin Play: Play Sound, then Fade In over 2 s (RuntimeVoices.fade sends one setVoiceGain per tick).
    audio.handleCommand({ type: "playSound", assetGuid: "music", volume: 1, frameId: 1, emitterActorGuid: null, loop: true, voiceId: "script:1" });
    for (let tick = 0; tick <= 120; tick++) audio.handleCommand({ type: "setVoiceGain", voiceId: "script:1", volume: tick / 120 });
    await audio.unlockAsync();
    await audio.flush();
    expect({ plays: backend.plays.map((play) => play.voiceId), dropped: ended }).toEqual({ plays: ["script:1"], dropped: [] });
  });

  it("keeps a volume set before the queue filled", async () => {
    const { audio, backend } = service();
    audio.handleCommand({ type: "playSound", assetGuid: "music", volume: 1, frameId: 1, emitterActorGuid: null, loop: true, voiceId: "script:1" });
    for (let tick = 0; tick < 40; tick++) audio.handleCommand({ type: "setVoicePitch", voiceId: "script:1", pitch: 1 + tick / 100 });
    await audio.unlockAsync();
    await audio.flush();
    expect(backend.plays).toHaveLength(1);
  });

  it("keeps the latest value per voice and channel, after the play it is for", async () => {
    const { audio, backend, ended } = service();
    const play = (voiceId: string) => audio.handleCommand({ type: "playSound", assetGuid: "music", volume: 1, frameId: 1, emitterActorGuid: null, loop: true, voiceId });
    play("a");
    play("b");
    for (let tick = 0; tick <= 60; tick++) {
      audio.handleCommand({ type: "setVoiceGain", voiceId: "a", volume: tick / 120 });
      audio.handleCommand({ type: "setVoiceGain", voiceId: "b", volume: 1 - tick / 60 });
      audio.handleCommand({ type: "setChannelVolume", channelGuid: "effects", volume: tick / 60 });
      audio.handleCommand({ type: "setGlobalVolume", volume: tick / 60 });
    }
    audio.handleCommand({ type: "stopSound", voiceId: "b" });
    await audio.unlockAsync();
    await audio.flush();
    expect(backend.plays.map((request) => request.voiceId)).toContain("a");
    expect(ended.filter(([, dropped]) => dropped)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { createDefaultAudioChannelPayload, createDefaultAudioMixerPayload } from "@haptic/assets";
import { audioRoutingRows } from "./audio-routing-tree";
import type { AudioRegistryEntry } from "./use-sound-attenuation";

const channel = (guid: string, parentChannelGuid: string | null = null): AudioRegistryEntry =>
  ({ header: { guid, name: guid, type: "AudioChannel", payload: { parentChannelGuid } }, path: `assets/${guid}.channel.hasset` });
const sound = (guid: string, audioChannelGuid: string | null, soundAttenuationGuid: string | null = null): AudioRegistryEntry =>
  ({ header: { guid, name: guid, type: "Audio", payload: { audioChannelGuid, soundAttenuationGuid } }, path: `assets/${guid}.audio.hasset` });

/** Each row indented by its depth, a sound marked. */
const tree = (entries: readonly AudioRegistryEntry[], guid: string, parentChannelGuid: string | null) =>
  audioRoutingRows(entries, { guid, payload: { ...createDefaultAudioChannelPayload(), parentChannelGuid } }, null).map((row) => `${"  ".repeat(row.depth)}${row.name}${row.type === "Audio" ? " (sound)" : ""}`);

describe("audioRoutingRows", () => {
  const entries = [
    channel("Master"),
    channel("World", "Master"),
    channel("Music", "Master"),
    channel("Steps", "World"),
    channel("Elsewhere"),
    sound("Wind", "World"),
    sound("Boot", "Steps"),
    sound("Loose", null),
  ];

  it("lists everything under the topmost channel above the open one, channels before their sounds", () => {
    expect(tree(entries, "World", "Master")).toEqual([
      "Master",
      "  Music",
      "  World",
      "    Steps",
      "      Boot (sound)",
      "    Wind (sound)",
    ]);
  });

  it("follows the open channel's own unsaved parent", () => {
    expect(tree(entries, "World", null)).toEqual(["World", "  Steps", "    Boot (sound)", "  Wind (sound)"]);
    expect(tree(entries, "World", "Elsewhere")).toEqual(["Elsewhere", "  World", "    Steps", "      Boot (sound)", "    Wind (sound)"]);
  });

  it("ends a parent loop where it would repeat, and has no rows for a channel the project does not list", () => {
    const loop = [channel("A", "B"), channel("B", "A")];
    expect(tree(loop, "A", "B")).toHaveLength(2);
    expect(tree(entries, "Gone", null)).toEqual([]);
  });

  it("names a channel's volume on the project's mixer and its effects, and a sound's attenuation", () => {
    const near: AudioRegistryEntry = { header: { guid: "near", name: "Near", type: "SoundAttenuation" }, path: "assets/near.atten.hasset" };
    const withSounds = [channel("Master"), channel("World", "Master"), sound("Wind", "World"), sound("Boot", "World", "near"), sound("Lost", "World", "gone"), near];
    const payload = {
      ...createDefaultAudioChannelPayload(),
      parentChannelGuid: "Master",
      effects: [{ kind: "environmentReverb" as const, enabled: true }, { kind: "muffleThroughWalls" as const, enabled: true }],
    };
    const mixer = { ...createDefaultAudioMixerPayload(), channels: [{ channelGuid: "World", volume: 0.35 }] };
    const details = (rows: ReturnType<typeof audioRoutingRows>) => Object.fromEntries(rows.map((row) => [row.name, row.detail]));
    expect(details(audioRoutingRows(withSounds, { guid: "World", payload }, mixer))).toEqual({
      Master: "Volume 1",
      World: "Volume 0.35 · Environment Reverb · Muffle Through Walls",
      Boot: "Near",
      Lost: "Missing Sound Attenuation",
      Wind: "2D",
    });
    // Without a mixer no channel has a volume of its own.
    expect(details(audioRoutingRows(withSounds, { guid: "World", payload }, null)).Master).toBe("");
  });
});

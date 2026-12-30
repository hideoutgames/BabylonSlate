import {
  audioChannelHasParentCycle,
  normalizeAudioChannelPayload,
  normalizeAudioPayload,
  type AudioChannelPayload,
  type AudioMixerPayload,
} from "@haptic/assets";
import type { AudioRegistryEntry } from "./use-sound-attenuation";
import { asRecord } from "./as-record";

export interface AudioRoutingRow {
  guid: string;
  name: string;
  type: "AudioChannel" | "Audio";
  /** What the sound gets here: a channel's volume on the project's mixer and its effects, or an Audio asset's attenuation. */
  detail: string;
  depth: number;
  hasChildren: boolean;
}

const EFFECT_LABELS: Record<AudioChannelPayload["effects"][number]["kind"], string> = {
  environmentReverb: "Environment Reverb",
  muffleThroughWalls: "Muffle Through Walls",
};

/**
 * The Audio Channels the channel at `openPath` can sit under: every other one that does not sit under it already, at
 * any depth, since that would close a loop, which Play refuses to follow. `edited` holds the open tabs' channels by
 * path, whose unsaved parents count.
 */
export function audioParentChannelChoices<T extends AudioRegistryEntry>(
  entries: readonly T[], openPath: string | undefined, edited: ReadonlyMap<string, unknown> = new Map(),
): T[] {
  const channels = entries.filter((entry) => entry.header.type === "AudioChannel");
  const open = channels.find((entry) => entry.path === openPath);
  if (!open) return channels;
  const parents = new Map(channels.map((entry) => [entry.header.guid, normalizeAudioChannelPayload(asRecord(edited.get(entry.path) ?? entry.header.payload)).parentChannelGuid]));
  const closesLoop = (guid: string) => audioChannelHasParentCycle(new Map(parents).set(open.header.guid, guid), open.header.guid);
  return channels.filter((entry) => entry !== open && !closesLoop(entry.header.guid));
}

/**
 * How sounds reach a channel: from the topmost channel it sits under, every channel below that one and the sounds
 * that play through each, channels before sounds and each by name. `open` is the open channel, with its payload as
 * edited; `mixer` the project's Audio Mixer, without which a channel has no volume to name; `edited` the open tabs'
 * channels and sounds by path, whose unsaved edits count. A parent loop, which the editor refuses to play, ends where
 * it would repeat.
 */
export function audioRoutingRows(
  entries: readonly AudioRegistryEntry[],
  open: { guid: string; payload: AudioChannelPayload },
  mixer: AudioMixerPayload | null,
  edited: ReadonlyMap<string, unknown> = new Map(),
): AudioRoutingRow[] {
  const payloadOf = (entry: AudioRegistryEntry) => asRecord(edited.get(entry.path) ?? entry.header.payload);
  const channels = new Map(entries.filter((entry) => entry.header.type === "AudioChannel").map((entry) => [
    entry.header.guid,
    {
      name: entry.header.name,
      payload: entry.header.guid === open.guid ? open.payload : normalizeAudioChannelPayload(payloadOf(entry)),
    },
  ]));
  if (!channels.has(open.guid)) return [];
  const parentOf = (guid: string) => {
    const parent = channels.get(guid)?.payload.parentChannelGuid ?? null;
    return parent !== null && channels.has(parent) ? parent : null;
  };
  const above = new Set([open.guid]);
  let root = open.guid;
  for (let parent = parentOf(root); parent !== null && !above.has(parent); parent = parentOf(parent)) {
    above.add(parent);
    root = parent;
  }
  const channelDetail = (guid: string) => [
    // A channel the mixer does not list plays at full volume.
    ...(mixer ? [`Volume ${Number((mixer.channels.find((row) => row.channelGuid === guid)?.volume ?? 1).toFixed(2))}`] : []),
    ...channels.get(guid)!.payload.effects.filter((effect) => effect.enabled).map((effect) => EFFECT_LABELS[effect.kind]),
  ].join(", ");
  const nameOf = new Map(entries.map((entry) => [entry.header.guid, entry.header.name]));
  const sounds = entries
    .filter((entry) => entry.header.type === "Audio")
    .map((entry) => ({ guid: entry.header.guid, name: entry.header.name, payload: normalizeAudioPayload(payloadOf(entry)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ordered = [...channels].map(([guid, { name }]) => ({ guid, name })).sort((a, b) => a.name.localeCompare(b.name));
  const rows: AudioRoutingRow[] = [];
  const listed = new Set<string>();
  const visit = (guid: string, depth: number) => {
    listed.add(guid);
    const children = ordered.filter((channel) => !listed.has(channel.guid) && parentOf(channel.guid) === guid);
    const played = sounds.filter((sound) => sound.payload.audioChannelGuid === guid);
    rows.push({
      guid, name: channels.get(guid)!.name, type: "AudioChannel", detail: channelDetail(guid),
      depth, hasChildren: children.length + played.length > 0,
    });
    for (const child of children) if (!listed.has(child.guid)) visit(child.guid, depth + 1);
    for (const { guid: sound, name, payload } of played) {
      rows.push({
        guid: sound, name, type: "Audio",
        detail: payload.soundAttenuationGuid ? nameOf.get(payload.soundAttenuationGuid) ?? "Missing Sound Attenuation" : "2D",
        depth: depth + 1, hasChildren: false,
      });
    }
  };
  visit(root, 0);
  return rows;
}

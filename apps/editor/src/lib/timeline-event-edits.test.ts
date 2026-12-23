import { describe, expect, it } from "vitest";
import { createTimelineClip, type SerializedScene, type SerializedTimelineClip } from "@haptic/core";
import {
  addTimelineEventTrack,
  copyTimelineSelectedKeys,
  pasteTimelineSelectedKeys,
  deleteTimelineEventKeys,
  moveTimelineEventTrack,
  renameTimelineEventTrack,
  setTimelineEventKeyTime,
  setTimelineEventKeyValue,
  setTimelineEventKeys,
  setTimelineEventTrackInputs,
  shiftTimelineEventKeys,
  snapshotTimelineEventKeys,
  syncTimelineEventDispatcher,
  timelineEventKeyValue,
  toggleTimelineEventKey,
} from "./timeline-event-edits";

let next = 0;
const newId = () => `id${next++}`;

function clipWithTracks(): SerializedTimelineClip {
  let clip: SerializedTimelineClip = { ...createTimelineClip("intro", "Intro"), length: 2 };
  clip = addTimelineEventTrack(clip, newId).clip;
  clip = addTimelineEventTrack(clip, newId).clip;
  return clip;
}

describe("Custom Event Track edits", () => {
  it("names new and renamed tracks apart from each other and the built-in events", () => {
    const clip = clipWithTracks();
    expect(clip.eventTracks.map((track) => track.name)).toEqual(["On Event", "On Event 2"]);
    const [first, second] = clip.eventTracks;
    expect(renameTimelineEventTrack(clip, second!.id, "On Event").eventTracks[1]!.name).toBe("On Event 2");
    expect(renameTimelineEventTrack(clip, first!.id, "On Finished").eventTracks[0]!.name).toBe("On Finished 2");
    expect(renameTimelineEventTrack(clip, first!.id, "On Door Open").eventTracks[0]!.name).toBe("On Door Open");
    expect(moveTimelineEventTrack(clip, second!.id, -1).eventTracks.map((track) => track.id)).toEqual([second!.id, first!.id]);
  });

  it("adds a key per frame, toggles it, and keeps values of inputs that stay", () => {
    let clip = clipWithTracks();
    const trackId = clip.eventTracks[0]!.id;
    clip = setTimelineEventTrackInputs(clip, trackId, [
      { name: "Line", typeId: "string", direction: "in" }, { name: "Volume", typeId: "float", direction: "in" },
    ]);
    const { clip: keyed, added } = setTimelineEventKeys(clip, [trackId], 0.5, newId);
    expect(setTimelineEventKeys(keyed, [trackId], 0.51, newId).added).toEqual([]);
    clip = setTimelineEventKeyValue(keyed, added[0]!, "Line", "Hello");
    clip = setTimelineEventKeyValue(clip, added[0]!, "Volume", 2);
    const key = clip.eventTracks[0]!.keys[0]!;
    expect(timelineEventKeyValue(key, { name: "Volume", typeId: "float", direction: "in" })).toBe(2);
    clip = setTimelineEventTrackInputs(clip, trackId, [
      { name: "Line", typeId: "string", direction: "in" }, { name: "Volume", typeId: "int", direction: "in" },
    ]);
    expect(clip.eventTracks[0]!.keys[0]!.values).toEqual({ Line: "Hello" });
    expect(timelineEventKeyValue(clip.eventTracks[0]!.keys[0]!, clip.eventTracks[0]!.inputs[1]!)).toBe(0);
    expect(toggleTimelineEventKey(clip, trackId, 0.5, newId).eventTracks[0]!.keys).toEqual([]);
  });

  it("moves keys within the clip, replacing a key they land on, and deletes them", () => {
    let clip = clipWithTracks();
    const trackId = clip.eventTracks[0]!.id;
    const a = setTimelineEventKeys(clip, [trackId], 0.5, newId);
    const b = setTimelineEventKeys(a.clip, [trackId], 1.5, newId);
    clip = b.clip;
    const snapshot = snapshotTimelineEventKeys(clip, a.added);
    expect(shiftTimelineEventKeys(clip, snapshot, 5).eventTracks[0]!.keys.map((key) => key.time)).toEqual([1.5, 2]);
    expect(shiftTimelineEventKeys(clip, snapshot, 1).eventTracks[0]!.keys.map((key) => key.id)).toEqual([a.added[0]!.keyId]);
    expect(setTimelineEventKeyTime(clip, b.added[0]!, 0.25).eventTracks[0]!.keys.map((key) => key.time)).toEqual([0.25, 0.5]);
    expect(deleteTimelineEventKeys(clip, b.added).eventTracks[0]!.keys.map((key) => key.time)).toEqual([0.5]);
  });

  it("never moves keys before the start because one is past the end of a shortened clip", () => {
    const start = clipWithTracks();
    const trackId = start.eventTracks[0]!.id;
    const a = setTimelineEventKeys(start, [trackId], 0, newId);
    const b = setTimelineEventKeys(a.clip, [trackId], 1.5, newId);
    const clip = { ...b.clip, length: 1 };
    const snapshot = snapshotTimelineEventKeys(clip, [...a.added, ...b.added]);
    const moved = (delta: number) => shiftTimelineEventKeys(clip, snapshot, delta).eventTracks[0]!.keys.map((key) => key.time);
    expect([moved(0), moved(1), moved(-1)]).toEqual([[0, 1.5], [0, 1.5], [0, 1.5]]);
  });

  it("carries a rename and new inputs to the script's Bind nodes and their bound events", () => {
    const clipClass = "TimelineClip:level:intro";
    const scene = {
      actors: [], settings: {},
      script: {
        nodes: [
          { id: "bind", type: "flow.dispatcher.bind", position: { x: 0, y: 0 }, data: { name: "On Line", classId: clipClass, implicitSelf: false, pins: [] } },
          { id: "other", type: "flow.dispatcher.bind", position: { x: 0, y: 0 }, data: { name: "On Line", classId: "TimelineClip:level:outro", implicitSelf: false, pins: [] } },
          { id: "handler", type: "flow.event.custom", position: { x: 0, y: 0 }, data: { name: "Show Line", pins: [] } },
        ],
        edges: [{ id: "d", source: "handler", sourceHandle: "OutputDelegate", target: "bind", targetHandle: "event" }],
      },
    } as unknown as SerializedScene;
    const track = { id: "e", name: "On Subtitle", inputs: [{ name: "Text", typeId: "string", direction: "in" as const }], keys: [] };
    const next = syncTimelineEventDispatcher(scene, "intro", "On Line", track).script!;
    expect(next.nodes[0]!.data).toMatchObject({ name: "On Subtitle", pins: track.inputs, title: "Bind Event to On Subtitle" });
    expect(next.nodes[1]!.data.name).toBe("On Line");
    expect(next.nodes[2]!.data.pins).toEqual([{ name: "Text", typeId: "string", direction: "out" }]);
  });
});

describe("copying and pasting event keys", () => {
  const key = (id: string, Time: number, Value: unknown) => ({ id, Time, Value, Interpolation: "linear" as const, ArriveTangent: 0, LeaveTangent: 0 });

  it("copies event keys with property keys and pastes both at the playhead, keeping the values of inputs the track has", () => {
    let clip = clipWithTracks();
    const [line] = clip.eventTracks;
    clip = setTimelineEventTrackInputs(clip, line!.id, [{ name: "Text", typeId: "string", direction: "in" }]);
    clip = setTimelineEventKeys(clip, [line!.id], 0.5, newId).clip;
    const lineKey = clip.eventTracks[0]!.keys[0]!;
    clip = setTimelineEventKeyValue(clip, { trackId: line!.id, keyId: lineKey.id }, "Text", "Hello");
    clip = { ...clip, objects: [{ id: "o", actorId: "door", tracks: [
      { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("k", 1, { x: 1, y: 0, z: 0 })] },
    ] }] };
    const copied = copyTimelineSelectedKeys(clip, [{ trackId: line!.id, keyId: lineKey.id }, { trackId: "loc", keyId: "k" }])!;
    expect(copied.origin).toBe(0.5);
    const { clip: pasted, pasted: refs } = pasteTimelineSelectedKeys(clip, copied, 1.25, newId);
    expect(pasted.eventTracks[0]!.keys.map((entry) => [entry.time, entry.values])).toEqual([[0.5, { Text: "Hello" }], [1.25, { Text: "Hello" }]]);
    expect(pasted.objects[0]!.tracks[0]!.keys.map((entry) => entry.Time)).toEqual([1, 1.75]);
    expect(refs).toHaveLength(2);
  });

  it("pastes event keys onto an event track of the same name in another clip, and drops keys past the end", () => {
    let source = clipWithTracks();
    const trackId = source.eventTracks[1]!.id;
    source = setTimelineEventKeys(source, [trackId], 0, newId).clip;
    source = setTimelineEventKeys(source, [trackId], 1, newId).clip;
    const copied = copyTimelineSelectedKeys(source, source.eventTracks[1]!.keys.map((entry) => ({ trackId, keyId: entry.id })))!;
    // Another clip: its "On Event 2" track has another id, and it is 1.5 s long.
    let target: SerializedTimelineClip = { ...createTimelineClip("outro", "Outro"), length: 1.5 };
    target = addTimelineEventTrack(target, newId).clip;
    target = addTimelineEventTrack(target, newId).clip;
    const pasted = pasteTimelineSelectedKeys(target, copied, 1, newId).clip;
    expect(pasted.eventTracks[1]!.keys.map((entry) => entry.time)).toEqual([1]);
    expect(pasted.eventTracks[0]!.keys).toEqual([]);
    expect(copyTimelineSelectedKeys(source, [])).toBeNull();
  });
});

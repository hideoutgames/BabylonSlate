import { describe, expect, it } from "vitest";
import {
  applyTimelineClipToScene, createActor, createTimelineClip, eulerDegreesToQuaternion, type EulerDegrees, type SerializedScene,
  type SerializedTimelineClip, type SerializedTransform, type TimelineKey,
} from "@haptic/core";
import { timelineInspectorEdit, timelineTransformEdit } from "./timeline-transform-edit";
import { spatialTransformPropertyRows } from "./transform-property-rows";

const key = (id: string, Time: number, Value: unknown): TimelineKey => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });
const identity: [number, number, number, number] = [0, 0, 0, 1];

const clip = (muted = false): SerializedTimelineClip => ({
  ...createTimelineClip("c", "Intro"),
  objects: [{ id: "o", actorId: "door", tracks: [
    { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", ...(muted ? { muted: true } : {}),
      keys: [key("k0", 0, { x: 0, y: 0, z: 0 }), key("k2", 2, { x: 4, y: 0, z: 0 })] },
    { id: "rot", target: { kind: "transform", property: "rotation" }, valueType: "rotator", keys: [key("r0", 0, { pitch: 0, yaw: 170, roll: 0 })] },
  ] }],
});
const scene = (value: SerializedTimelineClip): SerializedScene =>
  ({ actors: [createActor("door", "Door")], settings: {}, timelineClips: [value] }) as unknown as SerializedScene;
const ids = () => {
  let next = 0;
  return () => `n${++next}`;
};

describe("timelineTransformEdit", () => {
  it("keeps tracked channels out of the document and keys them with Auto Key", () => {
    const base = scene(clip());
    // At 1 s the clip shows x = 2; the gizmo moved it to x = 3 and scaled it, which no track animates.
    const half = (170 * Math.PI) / 360;
    const live = { actorId: "door", position: [3, 0, 0] as [number, number, number], rotation: [0, Math.sin(half), 0, Math.cos(half)] as [number, number, number, number], scale: [2, 2, 2] as [number, number, number] };
    const edit = timelineTransformEdit(base, clip(), 1, [live], { autoKey: true, unkeyed: new Map(), newId: ids() });
    const door = edit.scene.actors[0]!;
    expect(door.transform.position).toEqual([0, 0, 0]);
    expect(door.transform.rotation).toEqual(identity);
    expect(door.transform.scale).toEqual([2, 2, 2]);
    const tracks = edit.scene.timelineClips![0]!.objects[0]!.tracks;
    expect(tracks[0]!.keys.find((entry) => entry.Time === 1)!.Value).toEqual({ x: 3, y: 0, z: 0 });
    // Rotation is unchanged at 170°, so it gets no key.
    expect(tracks[1]!.keys).toHaveLength(1);
    expect(edit.unkeyed.size).toBe(0);
  });

  it("previews tracked changes as unkeyed values without Auto Key", () => {
    const base = scene(clip());
    // A 20° turn past 170° keys as 190°, not -170°.
    const yaw = (190 * Math.PI) / 180;
    const live = { actorId: "door", position: [2, 0, 0] as [number, number, number], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const edit = timelineTransformEdit(base, clip(), 1, [live], { autoKey: false, unkeyed: new Map(), newId: ids() });
    expect(edit.scene).toBe(base);
    expect([...edit.unkeyed.keys()]).toEqual(["rot"]);
    expect((edit.unkeyed.get("rot") as { yaw: number }).yaw).toBeCloseTo(190, 3);
  });

  it.each<[string, EulerDegrees, EulerDegrees]>([
    ["X past 90 degrees", [80, 0, 0], [100, 0, 0]],
    ["X back from past 90 degrees", [100, 20, 0], [85, 20, 0]],
    ["Y past half a turn, X past 90 degrees", [120, 175, 0], [120, 190, 0]],
  ])("keys a turn of %s on from where it was", (_name, [pitch, yaw, roll], turned) => {
    const value = clip();
    value.objects[0]!.tracks[1]!.keys = [key("r0", 0, { pitch, yaw, roll })];
    const live = { actorId: "door", position: [2, 0, 0] as [number, number, number], rotation: eulerDegreesToQuaternion(turned), scale: [1, 1, 1] as [number, number, number] };
    const edit = timelineTransformEdit(scene(value), value, 1, [live], { autoKey: false, unkeyed: new Map(), newId: ids() });
    const keyed = edit.unkeyed.get("rot") as { pitch: number; yaw: number; roll: number };
    [keyed.pitch, keyed.yaw, keyed.roll].forEach((angle, axis) => expect(angle).toBeCloseTo(turned[axis]!, 3));
  });

  it.each<[string, SerializedTimelineClip["objects"][number]["tracks"][number]["target"], unknown, { width: unknown; scale: number[] }]>([
    ["its position only: the drag goes to its Width", { kind: "transform", property: "location" }, { x: 0, y: 0, z: 0 }, { width: 600, scale: [1, 1, 1] }],
    ["its scale: the drag is keyed, and its Width stays", { kind: "transform", property: "scale" }, { x: 1, y: 1, z: 1 }, { width: undefined, scale: [1, 1, 1] }],
    ["its Width: the drag goes to its scale", { kind: "component", componentId: "control", property: "width" }, 400, { width: undefined, scale: [1.5, 1, 1] }],
  ])("resizes a 2D Slider whose clip animates %s", (_name, target, value, expected) => {
    const animated: SerializedTimelineClip = { ...createTimelineClip("c", "Intro"), objects: [{ id: "o", actorId: "slider", tracks: [
      { id: "t", target, valueType: target.property === "width" ? "float" : "vec3", keys: [key("k", 0, value)] },
    ] }] };
    const base = { ...scene(animated), actors: [createActor("slider", "Slider", { components: [{ id: "control", classId: "2DSliderComponent", properties: {} }] })] };
    const live = { actorId: "slider", position: [0, 0, 0] as [number, number, number], rotation: identity, scale: [1.5, 1, 1] as [number, number, number] };
    const edit = timelineTransformEdit(base, animated, 0, [live], { autoKey: true, unkeyed: new Map(), newId: ids() });
    const slider = edit.scene.actors[0]!;
    expect({ width: slider.components[0]!.properties.width, scale: slider.transform.scale }).toEqual(expected);
  });

  it("edits the document for a muted track's channel", () => {
    const muted = clip(true);
    const base = scene(muted);
    const live = { actorId: "door", position: [5, 0, 0] as [number, number, number], rotation: identity, scale: [1, 1, 1] as [number, number, number] };
    const edit = timelineTransformEdit(base, muted, 1, [live], { autoKey: true, unkeyed: new Map(), newId: ids() });
    expect(edit.scene.actors[0]!.transform.position).toEqual([5, 0, 0]);
  });
});

describe("timelineInspectorEdit", () => {
  const context = { graphs: {}, parentOf: () => null };
  const withTracks = (): SerializedTimelineClip => ({
    ...createTimelineClip("c", "Intro"),
    length: 4,
    objects: [{ id: "o", actorId: "door", tracks: [
      { id: "vis", target: { kind: "visible", property: "visible" }, valueType: "bool", keys: [key("v0", 0, true)] },
      { id: "range", target: { kind: "component", componentId: "light", property: "range" }, valueType: "float", keys: [key("g0", 0, 10)] },
    ] }],
  });
  const lit = (value: SerializedTimelineClip): SerializedScene => ({
    actors: [{ ...createActor("door", "Door"), components: [{ id: "light", classId: "LightComponent", properties: { range: 5, intensity: 1 } }] }],
    settings: {}, timelineClips: [value],
  }) as unknown as SerializedScene;

  it("keys animated Visible and component properties at the playhead whatever Auto Key, and edits the rest of the actor", () => {
    const authored = lit(withTracks());
    // The Inspector shows the clip at 1 s: Visible on, Range 10.
    const shown = { ...authored, actors: [{ ...authored.actors[0]!, components: [{ ...authored.actors[0]!.components[0]!, properties: { range: 10, intensity: 1 } }] }] };
    const edited = { ...shown, actors: [{ ...shown.actors[0]!, visible: false, components: [{ ...shown.actors[0]!.components[0]!, properties: { range: 12, intensity: 3 } }] }] };
    const edit = timelineInspectorEdit(authored, shown, edited, withTracks(), 1, { autoKey: false, unkeyed: new Map([["range", 11]]), newId: ids(), context });
    const door = edit.scene.actors[0]!;
    expect(door.visible).toBe(true);
    expect(door.components[0]!.properties).toEqual({ range: 5, intensity: 3 });
    const tracks = edit.scene.timelineClips![0]!.objects[0]!.tracks;
    expect(tracks.map((track) => track.keys.map((entry) => [entry.Time, entry.Value]))).toEqual([[[0, true], [1, false]], [[0, 10], [1, 12]]]);
    expect([...edit.keyed].sort()).toEqual(["range", "vis"]);
    expect(edit.unkeyed.size).toBe(0);
  });

  it.each<[string, EulerDegrees, EulerDegrees]>([
    ["past 90 degrees", [120, 0, 0], [60, 0, 0]],
    ["past half a turn", [0, 200, 0], [0, 100, 0]],
    ["of two turns", [0, 0, 720], [0, 0, 360]],
  ])("keys a Rotation typed %s as typed, so the clip turns only that axis", (_name, typed, halfway) => {
    const value: SerializedTimelineClip = { ...clip(), length: 2 };
    value.objects[0]!.tracks = [{ ...value.objects[0]!.tracks[1]!, keys: [key("r0", 0, { pitch: 0, yaw: 0, roll: 0 })] }];
    const authored = scene(value);
    const shown = applyTimelineClipToScene(authored, value, 2);
    let transform: SerializedTransform = shown.actors[0]!.transform;
    const row = spatialTransformPropertyRows("actor", "3d", transform, (next) => { transform = next; }, { rotation: { field: "door" } }).find((entry) => entry.id === "actor-rotation");
    if (row?.kind !== "vector3") throw new Error("The Rotation row is missing");
    row.onChange([...typed]);
    const edit = timelineInspectorEdit(authored, shown, { ...shown, actors: [{ ...shown.actors[0]!, transform }] }, value, 2,
      { autoKey: true, unkeyed: new Map(), newId: ids(), context });
    const saved = edit.scene.timelineClips![0]!;
    const [pitch, yaw, roll] = typed;
    expect(saved.objects[0]!.tracks[0]!.keys.find((entry) => entry.Time === 2)!.Value).toEqual({ pitch, yaw, roll });
    const middle = applyTimelineClipToScene(edit.scene, saved, 1).actors[0]!.transform.rotation;
    const expected = eulerDegreesToQuaternion(halfway);
    expect(Math.abs(middle.reduce((sum, part, index) => sum + part * expected[index]!, 0))).toBeCloseTo(1, 5);
  });

  it("returns the document itself when only an unkeyed value changed", () => {
    const authored = scene(clip());
    // At 1 s the clip shows x = 2 and a 170° yaw; the Inspector edit sets x = 3.
    const shown = applyTimelineClipToScene(authored, clip(), 1);
    const edited = { ...shown, actors: [{ ...shown.actors[0]!, transform: { ...shown.actors[0]!.transform, position: [3, 0, 0] as [number, number, number] } }] };
    const edit = timelineInspectorEdit(authored, shown, edited, clip(), 1, { autoKey: false, unkeyed: new Map(), newId: ids(), context });
    expect(edit.scene).toBe(authored);
    expect([...edit.unkeyed]).toEqual([["loc", { x: 3, y: 0, z: 0 }]]);
  });
});

import { describe, expect, it } from "vitest";
import { createActor, createTimelineClip, type SerializedScene, type SerializedTimelineClip, type TimelineKey } from "@haptic/core";
import { keyRefId } from "@haptic/editor-kit";
import { formatTimelineValue, laneSelection, timelineKeyShape, timelineRowStructure, timelineRowValues, timelineRows, trackKeyRefs } from "./timeline-rows";

const key = (id: string, Time: number, Value: unknown, Interpolation: TimelineKey["Interpolation"] = "linear"): TimelineKey =>
  ({ id, Time, Value, Interpolation, ArriveTangent: 0, LeaveTangent: 0 });

const clip: SerializedTimelineClip = {
  ...createTimelineClip("c", "Intro"),
  objects: [
    { id: "o-door", actorId: "door", tracks: [
      { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("l0", 0, { x: 0, y: 0, z: 0 }), key("l1", 1, { x: 2, y: 0, z: 0 }, "constant")] },
      { id: "vis", target: { kind: "visible", property: "visible" }, valueType: "bool", keys: [key("v1", 1, false)] },
    ] },
    { id: "o-lamp", actorId: "lamp", tracks: [
      { id: "col", target: { kind: "component", componentId: "light", property: "color" }, valueType: "color", keys: [key("c0", 0, { x: 1, y: 0.5, z: 0, w: 1 })] },
    ] },
    { id: "o-gone", actorId: "missing", tracks: [] },
  ],
};
const scene = {
  actors: [createActor("door", "Door"), { ...createActor("lamp", "Lamp"), components: [{ id: "light", classId: "LightComponent", name: "Glow", properties: {} }] }],
} as unknown as SerializedScene;
const options = {
  scene, clip, time: 0.5, collapsed: new Set<string>(), filter: "",
  actorName: (actor: { name: string }) => actor.name,
  context: { graphs: {}, parentOf: () => null },
};

describe("timelineRows", () => {
  it("lists each object, then its tracks with the value at the playhead", () => {
    const rows = timelineRows(options);
    expect(rows.map((row) => [row.kind, row.label, row.value ?? null])).toEqual([
      ["group", "Door", null],
      ["track", "Location", "1, 0, 0"],
      ["track", "Visible", "False"],
      ["group", "Lamp", null],
      ["track", "Glow › Color", "#ff8000"],
      ["group", "Missing Actor", "No Tracks"],
    ]);
    // A group sums its tracks' keys, one per frame.
    expect(rows[0]!.keys.map((entry) => entry.time)).toEqual([0, 1]);
    expect(rows[1]!.keys.map((entry) => entry.shape)).toEqual(["diamond", "square"]);
    expect(rows[1]!.connect).toBe(true);
    expect(rows[4]!.gradient).toEqual([{ time: 0, color: "rgba(255, 128, 0, 1)" }]);
    expect(rows[5]!.muted).toBe(true);
  });

  it("fills a playhead move's values into the same rows, reusing every row whose value is unchanged", () => {
    const structure = timelineRowStructure(options);
    const before = timelineRowValues(structure, 0.5);
    expect(timelineRowValues(structure, 0.5, undefined, before)).toBe(before);
    const after = timelineRowValues(structure, 0.75, undefined, before);
    expect(after.map((row) => row.value ?? null)).toEqual([null, "1.50, 0, 0", "False", null, "#ff8000", "No Tracks"]);
    expect(after.map((row, index) => row === before[index])).toEqual([true, false, true, true, true, true]);
  });

  it("keeps the rows an edit leaves alone, also when rows move, and updates the changed ones", () => {
    const structure = timelineRowStructure(options);
    const before = timelineRowValues(structure, 0.5);
    const [door, lamp, gone] = clip.objects as [typeof clip.objects[number], typeof clip.objects[number], typeof clip.objects[number]];
    const moved = { ...door, tracks: [{ ...door.tracks[0]!, keys: [door.tracks[0]!.keys[0]!, { ...door.tracks[0]!.keys[1]!, Time: 2 }] }, door.tracks[1]!] };
    const next = timelineRowStructure({ ...options, scene: { ...scene }, clip: { ...clip, objects: [lamp, moved, gone] } }, structure);
    const after = timelineRowValues(next, 0.5, undefined, before);
    expect(after.map((row) => [row.id, before.includes(row)])).toEqual([
      ["o-lamp", true], ["col", true], ["o-door", false], ["loc", false], ["vis", true], ["o-gone", true],
    ]);
    expect(after[2]!.keys.map((entry) => entry.time)).toEqual([0, 1, 2]);
    expect(after[3]!.value).toBe("0.50, 0, 0");
    // A renamed or missing actor changes its rows though their tracks stay.
    const renamed = { ...scene, actors: [scene.actors[0]!, { ...scene.actors[1]!, name: "Lantern" }] };
    expect(timelineRowStructure({ ...options, scene: renamed }, structure).find((row) => row.id === "o-lamp")!.label).toBe("Lantern");
    expect(timelineRowStructure({ ...options, scene: { ...scene, actors: [] } }, structure).map((row) => row.muted)).toEqual([true, true, true, true, true, true]);
  });

  it("marks rows that cannot animate: a missing actor or component, a property gone or of another type", () => {
    const broken: SerializedTimelineClip = {
      ...clip,
      objects: [
        { id: "o-door", actorId: "door", tracks: [
          { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [] },
          // A Class variable the actor's Class no longer has.
          { id: "glow", target: { kind: "variable", property: "Glow" }, valueType: "float", keys: [] },
          // Location keyed as a float: its type changed.
          { id: "odd", target: { kind: "transform", property: "location" }, valueType: "float", keys: [] },
        ] },
        { id: "o-lamp", actorId: "lamp", tracks: [
          { id: "gone", target: { kind: "component", componentId: "removed", property: "intensity" }, valueType: "float", keys: [] },
        ] },
        { id: "o-gone", actorId: "missing", tracks: [{ id: "lost", target: { kind: "visible", property: "visible" }, valueType: "bool", keys: [] }] },
      ],
    };
    expect(timelineRows({ ...options, clip: broken }).map((row) => [row.id, row.problem ?? null])).toEqual([
      ["o-door", null],
      ["loc", null],
      ["glow", "property_unavailable"],
      ["odd", "property_unavailable"],
      ["o-lamp", null],
      ["gone", "missing_target"],
      ["o-gone", "missing_target"],
      ["lost", "missing_target"],
    ]);
  });

  it("hides collapsed objects' tracks and filters by actor or track", () => {
    expect(timelineRows({ ...options, collapsed: new Set(["o-door"]) }).map((row) => row.label)).toEqual(["Door", "Lamp", "Glow › Color", "Missing Actor"]);
    expect(timelineRows({ ...options, filter: "vis" }).map((row) => row.label)).toEqual(["Door", "Visible"]);
    expect(timelineRows({ ...options, filter: "lamp" }).map((row) => row.label)).toEqual(["Lamp", "Glow › Color"]);
  });

  it("finds a track, an actor and an event track by their words in another order", () => {
    const labels = (filter: string) => timelineRows({
      ...options,
      actorName: (actor: { name: string }) => (actor.name === "Door" ? "Front Door" : actor.name),
      clip: { ...clip, eventTracks: [{ id: "steps", name: "Left Step", inputs: [], keys: [] }] },
      filter,
    }).map((row) => row.label);
    expect(labels("color glow")).toEqual(["Lamp", "Glow › Color"]);
    expect(labels("door front")).toEqual(["Front Door", "Location", "Visible"]);
    expect(labels("step left")).toEqual(["Events", "Left Step"]);
  });
});

describe("key selection", () => {
  it("expands a group's summary key to its tracks' keys on that frame, and shows it selected when all are", () => {
    const [door] = timelineRows(options);
    const summary = door!.keys.find((entry) => entry.time === 1)!;
    const refs = trackKeyRefs(clip, [{ rowId: "o-door", keyId: summary.id }, { rowId: "col", keyId: "c0" }]);
    expect(refs).toEqual([{ trackId: "loc", keyId: "l1" }, { trackId: "vis", keyId: "v1" }, { trackId: "col", keyId: "c0" }]);
    const selected = new Set(refs.map((ref) => keyRefId({ rowId: ref.trackId, keyId: ref.keyId })));
    expect(laneSelection(clip, selected).has(keyRefId({ rowId: "o-door", keyId: summary.id }))).toBe(true);
    selected.delete(keyRefId({ rowId: "vis", keyId: "v1" }));
    expect(laneSelection(clip, selected).has(keyRefId({ rowId: "o-door", keyId: summary.id }))).toBe(false);
  });
});

describe("formatting", () => {
  it("formats values and picks key shapes by interpolation", () => {
    expect(formatTimelineValue("float", 3.14159)).toBe("3.14");
    expect(formatTimelineValue("rotator", { pitch: 0, yaw: 45.5, roll: 0 })).toBe("0, 45.50, 0");
    expect(formatTimelineValue("string", "Hi")).toBe("\"Hi\"");
    expect(formatTimelineValue("asset", "g1", (guid) => (guid === "g1" ? "Oak" : undefined))).toBe("Oak");
    expect(formatTimelineValue("asset", null)).toBe("None");
    expect(timelineKeyShape("float", "auto")).toBe("circle");
    expect(timelineKeyShape("float", "quadIn")).toBe("hourglass");
    // A custom easing curve is an easing too.
    expect(timelineKeyShape("float", "class:Snap")).toBe("hourglass");
    expect(timelineKeyShape("bool", "linear")).toBe("square");
  });

  it("shows a value that rounds to zero as 0, never negative zero", () => {
    expect(formatTimelineValue("vec3", { x: -0.001, y: -401.7249, z: -0 })).toBe("0.00, -401.72, 0");
    expect(formatTimelineValue("rotator", { pitch: -0.004, yaw: 0, roll: -1e-9 })).toBe("0.00, 0, 0.00");
    expect(formatTimelineValue("float", -0.002)).toBe("0.00");
    expect(formatTimelineValue("float", -0.005001)).toBe("-0.01");
  });
});

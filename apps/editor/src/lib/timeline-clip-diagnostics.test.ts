import { describe, expect, it } from "vitest";
import { createActor, createDefaultTimelineClipAsset, createTimelineClip, type SerializedTimelineClipAsset } from "@haptic/core";
import { timelineClipAssetDiagnostics, timelineClipDiagnostics, timelineTrackDiagnostics } from "./timeline-clip-diagnostics";

const track = (name: string) => ({ id: name, name, inputs: [], keys: [] });

describe("timelineClipDiagnostics", () => {
  it("reports Custom Event Tracks a script cannot tell apart", () => {
    const clip = { ...createTimelineClip("intro", "Intro"), eventTracks: [track("On Beat"), track("On_Beat"), track("On Finished"), track("On Line")] };
    const diagnostics = timelineClipDiagnostics([clip], { assetGuid: "level", graphId: "scene:level" });
    expect(diagnostics.map((entry) => [entry.code, entry.severity, entry.message])).toEqual([
      ["timeline.event_name_collision", "error", 'Intro: two Custom Event Tracks are named "On_Beat" and "On Beat".'],
      ["timeline.event_name_collision", "error", 'Intro: "On Finished" is the name of a built-in Timeline Clip event.'],
    ]);
    expect(timelineClipDiagnostics([{ ...clip, eventTracks: [track("On Line")] }], { assetGuid: "level", graphId: "g" })).toEqual([]);
  });
});

describe("timelineClipAssetDiagnostics", () => {
  const anchor = { assetGuid: "assets/Swing.timelineclip3d.hasset", graphId: "doc" };
  const proxy = (id: string, name: string, represents: "actor" | "component", classId: string) => ({ id, name, represents, classId, tracks: [] });
  const check = (payload: SerializedTimelineClipAsset, twoD = false) => timelineClipAssetDiagnostics(payload, {
    twoD,
    timelineAssetName: (guid) => (guid === "story" ? "Story" : undefined),
    classExists: (classId) => classId !== "Gone",
  }, anchor).map((entry) => [entry.severity, entry.code, entry.message]);

  it("reports a clip asset without its Timeline Asset", () => {
    expect(check(createDefaultTimelineClipAsset(""))).toEqual([
      ["error", "timeline.clip_asset_unbound", "It has no Timeline Asset. Pick one under Timeline Asset in the Inspector."],
    ]);
    expect(check(createDefaultTimelineClipAsset("deleted"))).toEqual([
      ["error", "timeline.clip_asset_unbound", "Its Timeline Asset was deleted. Pick another under Timeline Asset in the Inspector."],
    ]);
    expect(check(createDefaultTimelineClipAsset("story"))).toEqual([]);
  });

  it("reports shared proxy names, deleted Classes and components that do not suit the clip's type", () => {
    const payload = {
      ...createDefaultTimelineClipAsset("story"),
      proxies: [
        proxy("a", "Door", "actor", "Actor"),
        proxy("b", "Door", "actor", "Actor"),
        proxy("c", "Ghost", "actor", "Gone"),
        proxy("d", "Badge", "component", "2DTextComponent"),
        proxy("e", "Glow", "component", "LightComponent"),
      ],
    };
    expect(check(payload)).toEqual([
      ["error", "timeline.proxy_name_collision", "2 proxies are named Door. Rename them so each has its own Create input and nodes."],
      ["error", "timeline.proxy_class_missing", "Ghost: its Class Gone no longer exists. Remove the proxy or add it again with another Class."],
      ["warning", "timeline.proxy_placement", "Badge: 2DTextComponent is not a 3D component, so no object in a Scene can stand in for it."],
    ]);
    // In a 2D clip the 2D Text suits; a component Scene Layers refuse does not.
    expect(check({ ...payload, proxies: payload.proxies.slice(3) }, true).map((entry) => entry[2])).not.toContain(expect.stringContaining("Badge"));
  });
});

describe("timelineTrackDiagnostics", () => {
  it("warns for tracks whose actor or component is gone and for properties that can no longer be animated", () => {
    const clip = {
      ...createTimelineClip("intro", "Intro"),
      objects: [
        { id: "o1", actorId: "door", tracks: [
          { id: "ok", target: { kind: "transform" as const, property: "location" }, valueType: "vec3" as const, keys: [] },
          // Tracks name Class variables by member id: `speed` was renamed, `glow` was retyped to a Boolean, `gone` deleted.
          { id: "renamed", target: { kind: "variable" as const, property: "speed" }, valueType: "float" as const, keys: [] },
          { id: "retyped", target: { kind: "variable" as const, property: "glow" }, valueType: "float" as const, keys: [] },
          { id: "var", target: { kind: "variable" as const, property: "gone" }, valueType: "float" as const, keys: [] },
          { id: "comp", target: { kind: "component" as const, componentId: "removed", property: "intensity" }, valueType: "float" as const, keys: [] },
        ] },
        { id: "o2", actorId: "gone", tracks: [
          { id: "a", target: { kind: "visible" as const, property: "visible" }, valueType: "bool" as const, keys: [] },
          { id: "b", target: { kind: "transform" as const, property: "scale" }, valueType: "vec3" as const, keys: [] },
        ] },
      ],
    };
    const door = { nodes: [], edges: [], members: [
      { id: "speed", kind: "variable" as const, name: "Velocity", typeId: "float" },
      { id: "glow", kind: "variable" as const, name: "Glow On", typeId: "bool" },
    ] };
    const diagnostics = timelineTrackDiagnostics({ actors: [createActor("door", "Door", { classId: "DoorClass" })], timelineClips: [clip] },
      { graphs: { DoorClass: door }, parentOf: () => null }, { assetGuid: "level", graphId: "doc" });
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
      ["warning", "timeline.property_unavailable", "Intro: Door › Glow On: the variable's type changed, so the track no longer animates it. Play skips the track."],
      ["warning", "timeline.property_unavailable", "Intro: Door › the track animates a variable its Class no longer has. Play skips the track."],
      ["warning", "timeline.missing_target", "Intro: Door › Missing Component › intensity: its component no longer exists. Play skips the track."],
      ["warning", "timeline.missing_target", "Intro: the actor its 2 tracks animate no longer exists. Play skips them."],
    ]);
  });
});

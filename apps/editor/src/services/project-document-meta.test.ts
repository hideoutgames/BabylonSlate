import { describe, expect, it } from "vitest";
import { TIMELINE_CLIPS_META, createTimelineClip } from "@haptic/core";
import { headerMetaForSave } from "./project-document-meta";

describe("headerMetaForSave", () => {
  it("lists a Scene's or Scene Layer's Timeline Clips, so the registry can index Timeline Assets", () => {
    const content = { actors: [], timelineClips: [{ ...createTimelineClip("intro", "Intro"), timelineAsset: "hall" }] };
    for (const type of ["Scene", "SceneLayer"]) {
      expect(headerMetaForSave(type, content)?.[TIMELINE_CLIPS_META]).toEqual([
        { id: "intro", name: "Intro", timelineAsset: "hall", length: 5, events: [] },
      ]);
    }
    expect(headerMetaForSave("Scene", { actors: [] })).toBeUndefined();
  });

  it("summarizes a Scene Layer's script members in the Class header shape, and only a Scene Layer's", () => {
    const script = { nodes: [], edges: [], members: [{ id: "score", kind: "variable" as const, name: "Score", typeId: "int" }] };
    expect(headerMetaForSave("SceneLayer", { actors: [], script })?.script).toMatchObject({
      functions: [],
      variables: [{ id: "score", name: "Score", typeId: "int" }],
    });
    expect(headerMetaForSave("SceneLayer", { actors: [] })).toBeUndefined();
    expect(headerMetaForSave("Scene", { actors: [], script })).toBeUndefined();
  });

  it("lists a Blackboard's keys and their types, which type the values Behaviour Trees hold", () => {
    expect(headerMetaForSave("Blackboard", { name: "Board", keys: [
      { name: "Prey", type: { kind: "classRef", classId: "Actor" }, defaultValue: "Goblin" }, { name: "Speed", type: { kind: "float" }, defaultValue: 2, unit: "m/s" },
    ] })).toEqual({ keys: [{ name: "Prey", type: { kind: "classRef", classId: "Actor" } }, { name: "Speed", type: { kind: "float" } }] });
  });

  it("keeps a Timeline Asset's description", () => {
    expect(headerMetaForSave("Timeline", { description: "Hall", extra: 1 })).toEqual({ description: "Hall" });
  });

  it("keeps a Blend Space's Skeleton, axes and samples, which graphs resolve their players from", () => {
    expect(headerMetaForSave("BlendSpace", {
      skeletonGuid: "rig",
      axes: [{ name: "Speed", min: 0, max: 6, gridDivisions: 6, smoothingSeconds: 0, wrap: false }],
      samples: [{ animationGuid: "walk", x: 2, y: 0, rateScale: 1 }],
      stray: true,
    })).toEqual({
      skeletonGuid: "rig",
      previewModelGuid: null,
      axes: [{ name: "Speed", min: 0, max: 6, gridDivisions: 6, smoothingSeconds: 0, wrap: false }],
      samples: [{ animationGuid: "walk", x: 2, y: 0, rateScale: 1 }],
      eventMode: "highestWeight",
    });
  });

  it("keeps a Sprite Blend Space's layout, hysteresis and Keep Time", () => {
    expect(headerMetaForSave("SpriteBlendSpace", { samples: [{ animationGuid: "walk", x: 0 }], hysteresis: 0.1, keepTime: false })).toMatchObject({
      samples: [{ animationGuid: "walk", x: 0, y: 0, rateScale: 1 }],
      hysteresis: 0.1,
      keepTime: false,
    });
  });
});

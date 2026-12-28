import { describe, expect, it } from "vitest";
import { TIMELINE_CLIPS_META, createTimelineClip } from "@haptic/core";
import { normalizeSpriteBlendSpacePayload } from "@haptic/assets";
import type { SerializedComponent } from "@haptic/core";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { animClipCatalogFromAssets } from "../lib/anim-clip-catalog";
import { animGraphEventEntries } from "../lib/anim-graph-events";
import { animationGraphPropertyRows } from "../lib/asset-component-property-rows";
import { blendSpaceNodeDataOf } from "../lib/blend-space-editing";
import { classGraphFromHeaderPayload } from "../lib/logic-graph-document";
import { classMemberSymbolsFromGraphs } from "./graph-class-symbols";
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

  it("lists the Custom Events Add Node placed without a member, so a closed Class or Scene Layer offers the events it has open", () => {
    const placed = (id: string, data: Record<string, unknown>) => ({ id, type: "flow.event.custom", position: { x: 0, y: 0 }, data });
    const graph = {
      nodes: [
        placed("open-node", { name: "Open", pins: [{ id: "by", name: "By", typeId: "string", direction: "out" }] }),
        placed("close-node", { name: "Close" }),
        placed("parent-node", { name: "Knock", eventQualifier: "Inherited", eventId: "parent-knock" }),
      ],
      edges: [],
      members: [{ id: "close", kind: "event" as const, name: "Close" }],
    };
    const events = (payload: Record<string, unknown> | undefined) => classMemberSymbolsFromGraphs({ Door: classGraphFromHeaderPayload(payload) }, { parentOf: () => "Actor" })
      .filter((symbol) => symbol.classId === "Door" && symbol.kind === "event")
      .map(({ id, name, pins }) => ({ id, name, pins: (pins ?? []).map((pin) => pin.name) }));
    const expected = [{ id: "close", name: "Close", pins: [] }, { id: "open-node", name: "Open", pins: ["By"] }];
    expect(events(headerMetaForSave("Class", graph))).toEqual(expected);
    expect(events(headerMetaForSave("SceneLayer", { actors: [], script: graph })?.script as Record<string, unknown> | undefined)).toEqual(expected);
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

  it("keeps a Sprite Animation's frames and frame events, which Play's clip catalog reads, without their collision shapes", () => {
    const payload = headerMetaForSave("SpriteAnimation", {
      frameDurationMs: 100,
      source: "frames",
      frames: [
        { textureGuid: "step-1", collision: { shapes: [{ kind: "box", x: 0, y: 0, width: 8, height: 8, rotation: 0 }] } },
        { textureGuid: "step-2", events: [{ name: "Step", triggerWeight: 0 }] },
        { textureGuid: "step-3", durationMs: 250, durationMsOverride: true },
      ],
    })!;
    const [clip] = animClipCatalogFromAssets([{ header: { guid: "walk", type: "SpriteAnimation", name: "Walk", payload } }]);
    expect(clip).toMatchObject({ durationMs: 450, frameStarts: [0, 100 / 450, 200 / 450], events: [{ name: "Step", timeMs: 100 }] });
    expect(payload.atlasTextures).toEqual(["step-1", "step-2", "step-3"]);
    expect(JSON.stringify(payload)).not.toContain("collision");
  });

  it("keeps a 3D Animation Graph's Skeleton, which the Inspector compares with the actor's Model's", () => {
    expect(headerMetaForSave("AnimationGraph3D", { skeletonGuid: "rig", stateMachine: { states: [] } })).toEqual({ skeletonGuid: "rig" });
    expect(headerMetaForSave("AnimationGraph3D", { skeletonGuid: null, stateMachine: { states: [] } })).toEqual({ skeletonGuid: null });
  });

  it("lets a 2D graph's event list and a Sprite Blend Space's samples read a saved Sprite Animation's events and length", () => {
    const payload = headerMetaForSave("SpriteAnimation", {
      frameDurationMs: 100,
      source: "frames",
      frames: [{ textureGuid: "step-1" }, { textureGuid: "step-2", events: [{ name: "Step", triggerWeight: 0 }] }, { textureGuid: "step-3", durationMs: 250, durationMsOverride: true }],
    })!;
    expect(animGraphEventEntries(createDefaultAnimGraph("Robot", { dimension: "2d" }), "2d", [{ header: { type: "SpriteAnimation", name: "Walk", payload } }]))
      .toEqual([{ name: "Step", window: false }]);
    const space = normalizeSpriteBlendSpacePayload({ samples: [{ animationGuid: "walk", x: 0 }] });
    const [clip] = animClipCatalogFromAssets([{ header: { guid: "walk", type: "SpriteAnimation", name: "Walk", payload } }]);
    expect(blendSpaceNodeDataOf(space, "2d", new Map([["walk", clip!]])).samples).toMatchObject([{ animationGuid: "walk", durationMs: 450 }]);
  });

  it("gives the Inspector no Skeleton warning for a saved 3D Animation Graph on its own Skeleton's Model", () => {
    const payloads: Record<string, { type: string; payload: Record<string, unknown> }> = {
      graph: { type: "AnimationGraph3D", payload: headerMetaForSave("AnimationGraph3D", { skeletonGuid: "rig", stateMachine: { states: [] } })! },
      knight: { type: "Model", payload: { materialSlots: [], skeletonGuid: "rig" } },
      crate: { type: "Model", payload: { materialSlots: [], skeletonGuid: null } },
    };
    const status = (modelGuid: string) => animationGraphPropertyRows(
      "actor",
      { id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid: "graph" } } as SerializedComponent,
      () => {},
      {
        sortingLayers: ["Default"], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => {},
        assetType: (guid) => (guid ? payloads[guid]?.type : undefined),
        assetPayload: (guid) => payloads[guid]?.payload,
        actorComponents: () => [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: modelGuid } } as SerializedComponent],
      },
    )[0]!.status;
    expect(status("knight")).toBeUndefined();
    expect(status("crate")).toMatch(/Skeleton differs/);
  });

  it("keeps a Sprite Blend Space's layout, hysteresis and Keep Time", () => {
    expect(headerMetaForSave("SpriteBlendSpace", { samples: [{ animationGuid: "walk", x: 0 }], hysteresis: 0.1, keepTime: false })).toMatchObject({
      samples: [{ animationGuid: "walk", x: 0, y: 0, rateScale: 1 }],
      hysteresis: 0.1,
      keepTime: false,
    });
  });
});

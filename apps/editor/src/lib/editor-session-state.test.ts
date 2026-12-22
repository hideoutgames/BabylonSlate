import { describe, expect, it } from "vitest";
import type { EditorCameraSessionState } from "@haptic/render";
import { EditorSessionState } from "./editor-session-state";
import type { ParticleModuleId } from "./particle-value-modes";

const orbit: EditorCameraSessionState = {
  pose3d: { target: { x: 3, y: 4, z: 5 }, alpha: 1.2, beta: 0.8, radius: 10 },
  pose2d: null,
};
const topDown: EditorCameraSessionState = {
  pose3d: { target: { x: 0, y: 0, z: 0 }, alpha: 0, beta: 0.1, radius: 30 },
  pose2d: null,
};

describe("EditorSessionState", () => {
  it("keeps graph pan/zoom per document surface", () => {
    const state = new EditorSessionState();
    state.saveGraphViewport("graph:Hero", "event", { x: 12, y: 34, zoom: 0.75 });
    state.saveGraphViewport("graph:Hero", "fn-1", { x: -5, y: 0, zoom: 2 });
    expect(state.loadGraphViewport("graph:Hero", "event")).toEqual({ x: 12, y: 34, zoom: 0.75 });
    expect(state.loadGraphViewport("graph:Hero", "fn-1")).toEqual({ x: -5, y: 0, zoom: 2 });
    expect(state.loadGraphViewport("graph:Hero", "fn-2")).toBeNull();
    expect(state.loadGraphViewport("graph:Villain", "event")).toBeNull();
  });

  it("gives a renamed document its own view state, never a stale entry left at the new id", () => {
    const state = new EditorSessionState();
    state.saveCameraPose("scene:assets/old.scene.hasset", orbit);
    state.saveCameraPose("scene:assets/new.scene.hasset", topDown);
    state.saveGraphViewport("scene:assets/new.scene.hasset", "default", { x: 1, y: 1, zoom: 1 });
    state.saveClosedModules(
      "scene:assets/new.scene.hasset",
      new Set<ParticleModuleId>(["bursts"]),
    );

    state.rekeyDocument("scene:assets/old.scene.hasset", "scene:assets/new.scene.hasset");

    expect(state.loadCameraPose("scene:assets/new.scene.hasset")).toEqual(orbit);
    expect(state.loadGraphViewport("scene:assets/new.scene.hasset", "default")).toBeNull();
    expect(state.loadClosedModules("scene:assets/new.scene.hasset")).toBeNull();
    expect(state.loadCameraPose("scene:assets/old.scene.hasset")).toBeNull();
  });

  it("forwards late writes through consecutive renames to the current id", () => {
    const state = new EditorSessionState();
    state.rekeyDocument("graph:a", "graph:b");
    state.rekeyDocument("graph:b", "graph:c");
    state.saveCameraPose("graph:a", orbit);
    state.saveGraphViewport("graph:b", "event", { x: 7, y: 8, zoom: 1.5 });

    expect(state.loadCameraPose("graph:c")).toEqual(orbit);
    expect(state.loadGraphViewport("graph:c", "event")).toEqual({ x: 7, y: 8, zoom: 1.5 });
    expect(state.loadCameraPose("graph:a")).toBeNull();

    state.rekeyDocument("graph:c", "graph:a");
    state.saveCameraPose("graph:a", topDown);
    expect(state.loadCameraPose("graph:a")).toEqual(topDown);
  });

  it("keeps each document's Preview Entry choices apart, notifies only real changes and follows a rename", () => {
    const state = new EditorSessionState();
    let notified = 0;
    const unsubscribe = state.subscribePreviewEntries(() => notified++);
    state.savePreviewEntry("scene-layer:hud", "switcher", 1);
    state.savePreviewEntry("scene-layer:hud", "switcher", 1);
    state.savePreviewEntry("graph:Menu", "prefab-root", 0);
    expect(notified).toBe(2);
    expect([...state.loadPreviewEntries("scene-layer:hud")]).toEqual([["switcher", 1]]);
    expect([...state.loadPreviewEntries("graph:Menu")]).toEqual([["prefab-root", 0]]);
    // A read returns the same map until a write, so a subscriber's snapshot only moves on a change.
    expect(state.loadPreviewEntries("scene-layer:hud")).toBe(state.loadPreviewEntries("scene-layer:hud"));

    state.rekeyDocument("scene-layer:hud", "scene-layer:menu-hud");
    expect(notified).toBe(3);
    expect(state.loadPreviewEntries("scene-layer:hud").size).toBe(0);
    expect([...state.loadPreviewEntries("scene-layer:menu-hud")]).toEqual([["switcher", 1]]);
    // Back to the entry Play starts with: nothing is kept.
    state.savePreviewEntry("scene-layer:menu-hud", "switcher", undefined);
    expect(state.loadPreviewEntries("scene-layer:menu-hud").size).toBe(0);
    unsubscribe();
    state.savePreviewEntry("graph:Menu", "prefab-root", 1);
    expect(notified).toBe(4);
  });

  it("keeps each Scene Layer tab's Preview Size apart, defaulting to Canvas, notifies only real changes and follows a rename", () => {
    const state = new EditorSessionState();
    let notified = 0;
    state.subscribeLayerPreviewSizes(() => { notified += 1; });
    expect(state.loadLayerPreviewSize("hud").preset).toBe("canvas");
    state.saveLayerPreviewSize("hud", { preset: "9:16", custom: { width: 1280, height: 720 } });
    state.saveLayerPreviewSize("hud", { preset: "9:16", custom: { width: 1280, height: 720 } });
    expect(notified).toBe(1);
    expect(state.loadLayerPreviewSize("hud").preset).toBe("9:16");
    expect(state.loadLayerPreviewSize("menu").preset).toBe("canvas");
    state.rekeyDocument("hud", "hud-renamed");
    expect(state.loadLayerPreviewSize("hud-renamed").preset).toBe("9:16");
    expect(state.loadLayerPreviewSize("hud").preset).toBe("canvas");
  });

  it("keeps copied Class members as a snapshot, apart from the Class they came from", () => {
    const state = new EditorSessionState();
    expect(state.hasCopiedClassMembers()).toBe(false);
    expect(state.readCopiedClassMembers()).toBeNull();

    const copied = {
      variables: [{ member: { id: "v", kind: "variable" as const, name: "Health" } }],
      functions: [],
      events: [],
    };
    state.copyClassMembers(copied);
    copied.variables[0]!.member.name = "Edited";
    expect(state.hasCopiedClassMembers()).toBe(true);

    const read = state.readCopiedClassMembers()!;
    expect(read.variables[0]!.member.name).toBe("Health");
    read.variables[0]!.member.name = "Edited again";
    expect(state.readCopiedClassMembers()!.variables[0]!.member.name).toBe("Health");
  });

  it("keeps one graph clipboard per kind of graph", () => {
    const state = new EditorSessionState();
    const clip = { nodes: [{ id: "log", position: { x: 0, y: 0 }, data: {} }], edges: [] };
    state.graphClipboard("script").write(clip);
    expect(state.graphClipboard("script").read()).toBe(clip);
    expect(state.graphClipboard("material").read()).toBeNull();
    expect(state.graphClipboard("extension:a/dialogue")).not.toBe(state.graphClipboard("extension:b/dialogue"));
  });

  it("keeps one copied component as a snapshot that pastes only onto its own class", () => {
    const state = new EditorSessionState();
    expect(state.hasCopiedComponent("2DRichTextComponent")).toBe(false);
    expect(state.readCopiedComponent()).toBeNull();

    const copied = { classId: "2DRichTextComponent", properties: { text: "Title", appearModes: ["fade"] } };
    state.copyComponent(copied);
    copied.properties.appearModes.push("scale");
    expect(state.hasCopiedComponent("2DRichTextComponent")).toBe(true);
    expect(state.hasCopiedComponent("2DTextComponent")).toBe(false);

    const read = state.readCopiedComponent()!;
    expect(read.properties).toEqual({ text: "Title", appearModes: ["fade"] });
    read.properties.text = "Edited";
    expect(state.readCopiedComponent()!.properties.text).toBe("Title");

    state.copyComponent({ classId: "MeshComponent", properties: {} });
    expect(state.hasCopiedComponent("2DRichTextComponent")).toBe(false);
    expect(state.hasCopiedComponent("MeshComponent")).toBe(true);
  });

  it("does not take a copy with nothing in it for something to paste", () => {
    const state = new EditorSessionState();
    state.copyClassMembers({ variables: [], functions: [], events: [] });
    expect(state.hasCopiedClassMembers()).toBe(false);
  });
});

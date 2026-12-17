import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import { keyRefId } from "@haptic/editor-kit";
import { createActor, createDefaultScene, createTimelineClip, type SerializedScene, type SerializedTimelineClip, type TimelineKey } from "@haptic/core";
import { SceneEditingProvider, useSceneEditing, type SceneEditingContextValue } from "../context/scene-editing-context";
import { SceneToolsProvider, useSceneTools } from "../context/scene-tools-context";
import { SceneDetailsPanel } from "./scene-details-panel";

const harness = vi.hoisted(() => ({
  scene: null as unknown as SerializedScene,
  applySceneChange: vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(async (_id, scene) => {
    harness.scene = scene;
    return true;
  }),
}));

vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "scene:main" }) }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  get openDocuments() {
    return [{ id: "scene:main", ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" }, content: harness.scene,
      layout: { sceneMode: "timeline" }, dirty: false }];
  },
  applySceneChange: harness.applySceneChange,
})));

const key = (id: string, Time: number, Value: unknown): TimelineKey => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });

/** Door's Location goes from x 0 at 0 s to x 4 at 2 s; at 1 s the clip shows x 2. Lamp is not in the clip. */
const clip = (): SerializedTimelineClip => ({
  ...createTimelineClip("intro", "Intro"),
  length: 4,
  objects: [{ id: "o-door", actorId: "door", tracks: [
    { id: "t-loc", target: { kind: "transform", property: "location" }, valueType: "vec3",
      keys: [key("k0", 0, { x: 0, y: 0, z: 0 }), key("k2", 2, { x: 4, y: 0, z: 0 })] },
  ] }],
});

const seen: { editing: SceneEditingContextValue | null; tools: ReturnType<typeof useSceneTools> | null } = { editing: null, tools: null };
function Probe() {
  seen.editing = useSceneEditing();
  seen.tools = useSceneTools();
  return null;
}

function tree() {
  return <SceneEditingProvider documentId="scene:main" documentActors={harness.scene.actors}>
    <SceneToolsProvider><Probe /><SceneDetailsPanel {...({} as IDockviewPanelProps)} /></SceneToolsProvider>
  </SceneEditingProvider>;
}

/** The Main scene in Timeline mode with the Intro clip selected and the playhead at 1 s. */
function renderTimelineMode(autoKey: boolean) {
  const view = render(tree());
  act(() => {
    seen.tools!.setTimelineClipId("intro");
    seen.tools!.setTimelineAutoKey(autoKey);
    seen.tools!.timelinePlayhead.set(1);
  });
  return { refresh: () => view.rerender(tree()) };
}

const timelineInspectorShown = () => screen.queryByTestId("timeline-inspector") !== null;
const positionX = () => screen.getByTestId("property-actor-position-x") as HTMLInputElement;
const lastScene = () => harness.applySceneChange.mock.calls.at(-1)![1];

beforeEach(() => {
  harness.scene = { ...createDefaultScene(), actors: [createActor("door", "Door"), createActor("lamp", "Lamp")], timelineClips: [clip()] };
});
afterEach(() => {
  cleanup();
  harness.applySceneChange.mockClear();
  seen.editing = null;
  seen.tools = null;
});

describe("Inspector in Timeline mode", () => {
  it("shows the most recent selection: the clip, then an actor, then a Timeline row, then the same actor again", () => {
    renderTimelineMode(false);
    expect(timelineInspectorShown()).toBe(true);

    act(() => seen.editing!.selectActor("door"));
    expect(timelineInspectorShown()).toBe(false);
    expect(screen.getByTestId("property-actor-name")).toBeTruthy();

    act(() => seen.tools!.setTimelineRowId("t-loc"));
    expect(timelineInspectorShown()).toBe(true);

    act(() => seen.editing!.selectActor("door"));
    expect(timelineInspectorShown()).toBe(false);

    act(() => seen.tools!.setTimelineKeySelection(new Set([keyRefId({ rowId: "t-loc", keyId: "k2" })])));
    expect(timelineInspectorShown()).toBe(true);
  });

  it("falls back to the clip when the actor selection is cleared or an Undo removes the selected actor", () => {
    const view = renderTimelineMode(false);
    act(() => seen.editing!.selectActor("lamp"));
    expect(timelineInspectorShown()).toBe(false);
    act(() => seen.editing!.selectActor(null));
    expect(timelineInspectorShown()).toBe(true);

    act(() => seen.editing!.selectActor("lamp"));
    expect(timelineInspectorShown()).toBe(false);
    // An Undo of Lamp's placement: the selection is pruned, which is not a selection.
    harness.scene = { ...harness.scene, actors: harness.scene.actors.filter((actor) => actor.id !== "lamp") };
    view.refresh();
    expect(seen.editing!.selectedActorIds).toEqual([]);
    expect(timelineInspectorShown()).toBe(true);
  });

  it("shows an animated Location at the playhead and keys an edit there with Auto Key, as the gizmo does", () => {
    renderTimelineMode(true);
    act(() => seen.editing!.selectActor("door"));
    expect(positionX().value).toBe("2");

    fireEvent.change(positionX(), { target: { value: "3" } });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = lastScene();
    expect(next.actors[0]!.transform.position).toEqual([0, 0, 0]);
    expect(next.timelineClips![0]!.objects[0]!.tracks[0]!.keys.map((entry) => [entry.Time, entry.Value])).toEqual([
      [0, { x: 0, y: 0, z: 0 }], [1, { x: 3, y: 0, z: 0 }], [2, { x: 4, y: 0, z: 0 }],
    ]);
    expect(seen.tools!.timelineUnkeyed.size).toBe(0);
  });

  it("previews an animated Location edit as an unkeyed value without Auto Key, leaving the document as it was", () => {
    const view = renderTimelineMode(false);
    act(() => seen.editing!.selectActor("door"));
    fireEvent.change(positionX(), { target: { value: "3" } });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    expect([...seen.tools!.timelineUnkeyed]).toEqual([["t-loc", { x: 3, y: 0, z: 0 }]]);
    view.refresh();
    expect(positionX().value).toBe("3");
  });

  it("edits the authored value of a property the clip does not animate", () => {
    renderTimelineMode(true);
    act(() => seen.editing!.selectActor("door"));
    fireEvent.change(screen.getByTestId("property-actor-scale-x"), { target: { value: "2" } });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = lastScene();
    expect(next.actors[0]!.transform.scale).toEqual([2, 1, 1]);
    expect(next.actors[0]!.transform.position).toEqual([0, 0, 0]);
    expect(next.timelineClips![0]!.objects[0]!.tracks[0]!.keys).toHaveLength(2);
  });
});

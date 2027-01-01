import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  createActor,
  createTimelineClip,
  type SerializedScene,
  type SerializedTimelineClip,
  type TimelineKey,
} from "@haptic/core";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { KeybindProvider } from "../context/keybind-context";
import { SceneToolsProvider, useSceneTools } from "../context/scene-tools-context";
import { setEditorQuiet } from "../lib/editor-quiet";
import { TimelinePanel } from "./timeline-panel";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {}
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const key = (id: string, Time: number, Value: unknown): TimelineKey => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });

const harness = vi.hoisted(() => ({
  scene: null as unknown as SerializedScene,
  // One list for every scene edit: such an edit changes no Class document, which a new list would stand for.
  documents: [{ id: "scene:main", ref: { kind: "scene", path: "Main.scene.hasset" }, get content() { return harness.scene; } }],
  activeDocumentId: "scene:main",
  selectedActorIds: [] as string[],
  selectActor: vi.fn<(id: string) => void>(),
  applySceneChange: vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(async (_id, scene) => {
    harness.scene = scene;
    return true;
  }),
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "scene:main" }),
  useOptionalDocumentWorkspace: () => ({ documentId: "scene:main" }),
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: harness.documents,
  activeDocumentId: harness.activeDocumentId,
  applySceneChange: harness.applySceneChange,
})));
vi.mock("../context/scene-editing-context", () => ({
  useOptionalSceneEditing: () => ({ selectedActorIds: harness.selectedActorIds, selectActor: harness.selectActor }),
}));

// Each track row has one keyframe button, so its renders count the row's.
const keyButtonRenders = vi.hoisted(() => ({ labels: [] as string[] }));
vi.mock("../components/icon-action-button", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/icon-action-button")>();
  return {
    ...actual,
    IconActionButton: (props: React.ComponentProps<typeof actual.IconActionButton>) => {
      if (props.label.includes("Key on")) keyButtonRenders.labels.push(props.label);
      return <actual.IconActionButton {...props} />;
    },
  };
});

const panel = {} as IDockviewPanelProps;
const clipOf = (scene: SerializedScene) => scene.timelineClips![0]!;
const lastClip = () => clipOf(harness.applySceneChange.mock.calls.at(-1)![1]);

function SelectClip({ id }: { id: string | null }) {
  const { setTimelineClipId } = useSceneTools();
  useEffect(() => setTimelineClipId(id), [id, setTimelineClipId]);
  return null;
}

function renderPanel(clipId: string | null = "intro", props = panel) {
  const tree = () => <KeybindProvider><SceneToolsProvider><SelectClip id={clipId} /><TimelinePanel {...props} /></SceneToolsProvider></KeybindProvider>;
  const view = render(tree());
  return { ...view, refresh: () => view.rerender(tree()) };
}

function sceneWith(clip: SerializedTimelineClip | null): SerializedScene {
  const door = createActor("door", "Door");
  const lamp = { ...createActor("lamp", "Lamp"), components: [{ id: "light", classId: "LightComponent", properties: { intensity: 2 } }] };
  return { actors: [door, lamp], settings: {}, ...(clip ? { timelineClips: [clip] } : {}) } as unknown as SerializedScene;
}

const animated = (): SerializedTimelineClip => ({
  ...createTimelineClip("intro", "Intro"),
  length: 4,
  objects: [{ id: "o-door", actorId: "door", tracks: [
    { id: "t-loc", target: { kind: "transform", property: "location" }, valueType: "vec3",
      keys: [key("k0", 0, { x: 0, y: 0, z: 0 }), key("k2", 2, { x: 4, y: 0, z: 0 })] },
  ] }],
});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  harness.applySceneChange.mockClear();
  harness.selectedActorIds = [];
});

describe("Timeline window", () => {
  it("says how to get a clip, and names the selected one", () => {
    harness.scene = sceneWith(null);
    const first = renderPanel(null);
    expect(screen.getByTestId("scene-timeline-title").textContent).toBe("No Timeline Clips");
    first.unmount();
    harness.scene = sceneWith(createTimelineClip("intro", "Intro"));
    const second = renderPanel(null);
    expect(screen.getByTestId("scene-timeline-title").textContent).toBe("No Clip Selected");
    second.unmount();
    renderPanel("intro");
    expect(screen.getByTestId("scene-timeline-title").textContent).toBe("Intro");
    expect(screen.getByTestId("scene-timeline-empty")).toBeTruthy();
  });

  it("adds the selected actors from the Track menu", async () => {
    harness.scene = sceneWith(createTimelineClip("intro", "Intro"));
    harness.selectedActorIds = ["lamp", "door"];
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-add-menu"));
    fireEvent.click(await screen.findByTestId("timeline-track-menu-selected"));
    expect(lastClip().objects.map((object) => object.actorId)).toEqual(["lamp", "door"]);
  });

  it("lists objects and tracks with the value at the playhead, and steps between keys", () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    const door = screen.getByTestId("timeline-row-o-door");
    expect(door.textContent).toContain("Door");
    const location = screen.getByTestId("timeline-row-t-loc");
    expect(location.textContent).toContain("Location");
    expect(location.textContent).toContain("0, 0, 0");
    fireEvent.click(screen.getByTestId("timeline-next-key"));
    expect(screen.getByTestId("timeline-row-t-loc").textContent).toContain("4, 0, 0");
    expect((screen.getByLabelText("Playhead Time") as HTMLInputElement).value).toContain("2");
    fireEvent.click(screen.getByTestId("timeline-previous-key"));
    expect(screen.getByTestId("timeline-row-t-loc").textContent).toContain("0, 0, 0");
    fireEvent.click(screen.getByTestId("timeline-go-end"));
    expect(screen.getByTestId("timeline-row-t-loc").textContent).toContain("4, 0, 0");
  });

  it("steps between property keys and event keys in time order", () => {
    harness.scene = sceneWith({ ...animated(), eventTracks: [{ id: "e-hit", name: "Hit", inputs: [], keys: [{ id: "e1", time: 1, values: {} }, { id: "e3", time: 3, values: {} }] }] });
    renderPanel();
    const time = () => Number.parseFloat((screen.getByLabelText("Playhead Time") as HTMLInputElement).value);
    const steps = (testId: string, count: number) => Array.from({ length: count }, () => {
      fireEvent.click(screen.getByTestId(testId));
      return time();
    });
    expect(steps("timeline-next-key", 3)).toEqual([1, 2, 3]);
    expect(steps("timeline-previous-key", 3)).toEqual([2, 1, 0]);
  });

  it("sets and removes the key on the playhead's frame from a track row", () => {
    harness.scene = sceneWith(animated());
    const view = renderPanel();
    fireEvent.click(screen.getByTestId("timeline-go-end"));
    fireEvent.click(screen.getByTestId("timeline-key-toggle-t-loc"));
    const keys = lastClip().objects[0]!.tracks[0]!.keys;
    expect(keys.map((entry) => [entry.Time, entry.Value])).toEqual([[0, { x: 0, y: 0, z: 0 }], [2, { x: 4, y: 0, z: 0 }], [4, { x: 4, y: 0, z: 0 }]]);
    view.refresh();
    fireEvent.click(screen.getByTestId("timeline-key-toggle-t-loc"));
    expect(lastClip().objects[0]!.tracks[0]!.keys.map((entry) => entry.Time)).toEqual([0, 2]);
  });

  it("renders only the dragged key's track row on each move", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 200));
    const clip = animated();
    const door = clip.objects[0]!;
    door.tracks.push(...["rotation", "scale"].map((property) => ({
      id: `t-${property}`, target: { kind: "transform" as const, property }, valueType: "vec3" as const, keys: [key(`k-${property}`, 1, { x: 1, y: 1, z: 1 })],
    })) as typeof door.tracks);
    harness.scene = sceneWith(clip);
    const view = renderPanel();
    const lanes = screen.getByTestId("keyframe-timeline-lanes");
    const dragged = () => clipOf(harness.scene).objects[0]!.tracks[0]!.keys[1]!.Time;
    // Location's key at 2 s, on the second row.
    const drag = { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientY: 24 + 12 };
    fireEvent.pointerDown(lanes, { ...drag, clientX: 193 });
    fireEvent.pointerMove(lanes, { ...drag, clientX: 223 });
    view.refresh();
    keyButtonRenders.labels = [];
    const before = dragged();
    expect(before).toBeGreaterThan(2);
    fireEvent.pointerMove(lanes, { ...drag, clientX: 253 });
    view.refresh();
    expect(dragged()).toBeGreaterThan(before);
    expect(keyButtonRenders.labels).toEqual(["Remove Key on Location"]);
  });

  it("waits behind another document or a game, then plays on from the same time, and plays while only its window is hidden", () => {
    const frames = new Map<number, FrameRequestCallback>();
    let now = 0;
    let nextId = 1;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.set(nextId, callback);
      return nextId++;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => void frames.delete(id));
    /** One second passes, in one frame. */
    const second = () => act(() => {
      now += 1000;
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(now);
    });
    const listeners = new Set<(event: { isVisible: boolean }) => void>();
    const showWindow = (isVisible: boolean) => act(() => listeners.forEach((listener) => listener({ isVisible })));
    const api = {
      isVisible: true,
      onDidVisibilityChange: (listener: (event: { isVisible: boolean }) => void) => {
        listeners.add(listener);
        return { dispose: () => listeners.delete(listener) };
      },
    };
    harness.scene = sceneWith(animated());
    onTestFinished(() => { harness.activeDocumentId = "scene:main"; });
    const view = renderPanel("intro", { api } as unknown as IDockviewPanelProps);
    const show = (inFront: boolean) => {
      harness.activeDocumentId = inFront ? "scene:main" : "class:other";
      act(() => view.refresh());
    };
    const time = () => parseFloat((screen.getByLabelText("Playhead Time") as HTMLInputElement).value);
    fireEvent.click(screen.getByTestId("timeline-loop"));
    fireEvent.click(screen.getByTestId("timeline-play"));
    second();
    expect(time()).toBe(1);

    show(false);
    expect(frames.size).toBe(0);
    second();
    second();
    show(true);
    // Still playing, without the time it was hidden for.
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(time()).toBe(1);
    second();
    expect(time()).toBe(2);

    act(() => setEditorQuiet(true));
    expect(frames.size).toBe(0);
    act(() => setEditorQuiet(false));
    second();
    expect(time()).toBe(3);

    // The Viewport previews the clip while another window covers the Timeline's: the 4 s clip goes on, into its next loop.
    showWindow(false);
    second();
    expect(time()).toBe(0);
  });

  it("keys the selected row's tracks with K at the playhead", () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-row-o-door"));
    act(() => screen.getByTestId("keyframe-timeline-ruler").focus());
    fireEvent.keyDown(screen.getByTestId("keyframe-timeline-ruler"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("keyframe-timeline-ruler"), { key: "k", code: "KeyK" });
    const keys = lastClip().objects[0]!.tracks[0]!.keys;
    expect(keys).toHaveLength(3);
    expect(keys[1]!.Time).toBeCloseTo(1 / 30);
    expect((keys[1]!.Value as { x: number }).x).toBeCloseTo(4 / 60);
  });

  it("sets a key with K right after a track's label is clicked", () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    const label = screen.getByTestId(`timeline-row-${animated().objects[0]!.tracks[0]!.id}`);
    fireEvent.click(label);
    // As a browser focuses what a click lands on, when it can hold the focus.
    act(() => label.focus());
    expect(document.activeElement).toBe(label);
    act(() => screen.getByTestId("keyframe-timeline-ruler").focus());
    fireEvent.keyDown(screen.getByTestId("keyframe-timeline-ruler"), { key: "ArrowRight" });
    act(() => label.focus());
    fireEvent.keyDown(label, { key: "k", code: "KeyK" });
    expect(lastClip().objects[0]!.tracks[0]!.keys).toHaveLength(3);
  });

  it("adds tracks from the Add Track dialog, with properties the clip has checked", async () => {
    harness.scene = sceneWith({ ...animated(), objects: [...animated().objects, { id: "o-lamp", actorId: "lamp", tracks: [] }] });
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-add-track-o-door"));
    const dialog = await screen.findByTestId("timeline-add-track-dialog");
    expect(within(dialog).getByText("Add Track to Door")).toBeTruthy();
    expect(within(dialog).getByTestId("timeline-add-track-item-transform::location").getAttribute("data-included")).toBe("true");
    fireEvent.click(within(dialog).getByText("Add Tracks"));
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByText("Visible"));
    fireEvent.click(within(dialog).getByText("Scale"));
    expect(within(dialog).getByText("2 selected")).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Add Tracks"));
    expect(lastClip().objects[0]!.tracks.map((track) => track.target.property)).toEqual(["location", "scale", "visible"]);
  });

  it("offers a Light's live properties for a component track", async () => {
    harness.scene = sceneWith({ ...createTimelineClip("intro", "Intro"), objects: [{ id: "o-lamp", actorId: "lamp", tracks: [] }] });
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-add-track-o-lamp"));
    const dialog = await screen.findByTestId("timeline-add-track-dialog");
    fireEvent.change(within(dialog).getByLabelText("Search Properties"), { target: { value: "inten" } });
    fireEvent.click(within(dialog).getByText("Intensity"));
    fireEvent.click(within(dialog).getByText("Add Tracks"));
    const [track] = lastClip().objects[0]!.tracks;
    expect(track).toMatchObject({ target: { kind: "component", componentId: "light", property: "intensity" }, valueType: "float", keys: [] });
  });

  it("adds a Custom Event Track from the Track menu and keys it at the playhead", async () => {
    harness.scene = sceneWith(animated());
    const view = renderPanel();
    fireEvent.click(screen.getByTestId("timeline-add-menu"));
    fireEvent.click(await screen.findByTestId("timeline-track-menu-event"));
    const track = lastClip().eventTracks[0]!;
    expect(track).toMatchObject({ name: "On Event", inputs: [], keys: [] });
    view.refresh();
    expect(screen.getByTestId("timeline-row-timeline:events").textContent).toContain("Events");
    expect(screen.getByTestId(`timeline-row-${track.id}`).textContent).toContain("On Event");
    fireEvent.click(screen.getByTestId("timeline-next-key"));
    fireEvent.click(screen.getByTestId(`timeline-key-toggle-${track.id}`));
    expect(lastClip().eventTracks[0]!.keys).toEqual([{ id: expect.any(String), time: 2, values: {} }]);
    view.refresh();
    fireEvent.click(screen.getByTestId(`timeline-key-toggle-${track.id}`));
    expect(lastClip().eventTracks[0]!.keys).toEqual([]);
  });

  it("deletes and reorders event tracks from their row menu", () => {
    harness.scene = sceneWith({ ...animated(), eventTracks: [
      { id: "e1", name: "On Open", inputs: [], keys: [{ id: "a", time: 1, values: {} }] },
      { id: "e2", name: "On Close", inputs: [], keys: [] },
    ] });
    const view = renderPanel();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-e2"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-up"));
    expect(lastClip().eventTracks.map((track) => track.id)).toEqual(["e2", "e1"]);
    view.refresh();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-e1"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-delete"));
    expect(lastClip().eventTracks.map((track) => track.id)).toEqual(["e2"]);
  });

  it.each(["its row menu", "the Delete key"])("asks before %s deletes an event track whose dispatcher the script binds, then deletes it", (way) => {
    harness.scene = {
      ...sceneWith({ ...animated(), eventTracks: [{ id: "e1", name: "On Open", inputs: [], keys: [] }] }),
      script: {
        nodes: [{ id: "bind", type: "flow.dispatcher.bind", position: { x: 0, y: 0 }, data: { name: "On Open", classId: "TimelineClip:main:intro" } }],
        edges: [],
      },
    } as unknown as SerializedScene;
    renderPanel();
    if (way === "its row menu") {
      fireEvent.contextMenu(screen.getByTestId("timeline-row-e1"));
      fireEvent.click(screen.getByTestId("timeline-row-menu-delete"));
    } else {
      fireEvent.click(screen.getByTestId("timeline-row-e1"));
      act(() => screen.getByTestId("keyframe-timeline-ruler").focus());
      fireEvent.keyDown(screen.getByTestId("keyframe-timeline-ruler"), { key: "Delete", code: "Delete" });
    }
    expect(screen.getByRole("heading", { name: "Delete On Open?" })).toBeTruthy();
    expect(screen.getByTestId("delete-references-list").textContent).toBe("Main (This Asset)1");
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(lastClip().eventTracks).toEqual([]);
  });

  it("offers no Set Key on a track whose Class variable was deleted, and still mutes it", () => {
    const clip = animated();
    clip.objects[0]!.tracks.push({ id: "t-gone", target: { kind: "variable", property: "member-gone" }, valueType: "float", keys: [key("g0", 0, 1)] });
    harness.scene = sceneWith(clip);
    const view = renderPanel();
    expect(screen.getByTestId("timeline-row-t-gone").textContent).toContain("Unknown Variable");
    fireEvent.contextMenu(screen.getByTestId("timeline-row-t-gone"));
    expect((screen.getByTestId("timeline-row-menu-set-key") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("timeline-row-menu-mute"));
    expect(lastClip().objects[0]!.tracks[1]).toMatchObject({ id: "t-gone", muted: true, keys: [key("g0", 0, 1)] });
    // The actor's Set Key keys its valid track only.
    view.refresh();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-o-door"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-set-key"));
    expect(lastClip().objects[0]!.tracks.map((track) => track.keys.length)).toEqual([2, 1]);
  });

  it("mutes and deletes tracks from the row menu", () => {
    harness.scene = sceneWith(animated());
    const view = renderPanel();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-t-loc"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-mute"));
    expect(lastClip().objects[0]!.tracks[0]!.muted).toBe(true);
    view.refresh();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-t-loc"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-delete"));
    expect(lastClip().objects[0]!.tracks).toEqual([]);
  });

  it("adds actors from the Actor From Outliner dialog, with the clip's actors checked", async () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-add-menu"));
    fireEvent.click(await screen.findByTestId("timeline-track-menu-actor"));
    const dialog = await screen.findByTestId("timeline-pick-actor");
    expect(within(dialog).getByTestId("timeline-pick-actor-door").getAttribute("data-included")).toBe("true");
    fireEvent.click(within(dialog).getByText("Lamp"));
    fireEvent.click(within(dialog).getByText("Add Actors"));
    expect(lastClip().objects.map((object) => object.actorId)).toEqual(["door", "lamp"]);
  });

  it("adds the selected actors with Shift+A while the window is shown", () => {
    harness.scene = sceneWith(animated());
    harness.selectedActorIds = ["lamp"];
    renderPanel();
    fireEvent.keyDown(document.body, { key: "A", code: "KeyA", shiftKey: true });
    expect(lastClip().objects.map((object) => object.actorId)).toEqual(["door", "lamp"]);
  });

  it("acts on a right-clicked key from its menu", async () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    // 400 px lanes show the 4 s clip between gutters of 10 and 24 px; the Location row is the second.
    const lanes = screen.getByTestId("keyframe-timeline-lanes");
    vi.spyOn(lanes, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 72));
    fireEvent.contextMenu(lanes, { clientX: 10 + 2 * 91.5, clientY: 36 });
    expect(await screen.findByTestId("timeline-key-menu-interpolation")).toBeTruthy();
    fireEvent.click(screen.getByTestId("timeline-key-menu-go"));
    expect(screen.getByTestId("timeline-row-t-loc").textContent).toContain("4, 0, 0");

    fireEvent.contextMenu(lanes, { clientX: 10 + 2 * 91.5, clientY: 36 });
    fireEvent.click(await screen.findByTestId("timeline-key-menu-delete"));
    expect(lastClip().objects[0]!.tracks[0]!.keys.map((entry) => entry.id)).toEqual(["k0"]);
  });

  it("pastes copied keys at the playhead from the empty-space menu", async () => {
    harness.scene = sceneWith(animated());
    const view = renderPanel();
    // 400 px lanes show the 4 s clip between gutters of 10 and 24 px; the Location row is the second.
    const lanes = screen.getByTestId("keyframe-timeline-lanes");
    vi.spyOn(lanes, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 72));
    const empty = { clientX: 10 + 3 * 91.5, clientY: 36 };
    fireEvent.contextMenu(lanes, empty);
    expect((await screen.findByTestId<HTMLButtonElement>("timeline-lane-menu-paste")).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("context-menu-backdrop"));

    fireEvent.contextMenu(lanes, { clientX: 10, clientY: 36 });
    fireEvent.click(await screen.findByTestId("timeline-key-menu-copy"));
    fireEvent.click(screen.getByTestId("timeline-go-end"));
    view.refresh();
    // Pressed at 3 s; the copy lands on the playhead at 4 s.
    fireEvent.contextMenu(lanes, empty);
    const paste = await screen.findByTestId<HTMLButtonElement>("timeline-lane-menu-paste");
    expect(paste.disabled).toBe(false);
    fireEvent.click(paste);
    expect(lastClip().objects[0]!.tracks[0]!.keys.map((entry) => [entry.Time, entry.Value])).toEqual([
      [0, { x: 0, y: 0, z: 0 }], [2, { x: 4, y: 0, z: 0 }], [4, { x: 0, y: 0, z: 0 }],
    ]);
  });

  it("selects a row's keys and moves rows from the row menu", () => {
    harness.scene = sceneWith({
      ...animated(),
      objects: [...animated().objects, { id: "o-lamp", actorId: "lamp", tracks: [] }],
    });
    const view = renderPanel();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-o-door"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-select-keys"));
    const lanes = screen.getByTestId("keyframe-timeline-lanes");
    act(() => lanes.focus());
    fireEvent.keyDown(lanes, { key: "Delete", code: "Delete" });
    expect(lastClip().objects[0]!.tracks[0]!.keys).toEqual([]);

    view.refresh();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-o-door"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-down"));
    expect(lastClip().objects.map((object) => object.id)).toEqual(["o-lamp", "o-door"]);
  });

  it("hands the selection from a row to the keys chosen after it, so Delete and Set Key mean the keys", () => {
    harness.scene = sceneWith({ ...animated(), objects: [...animated().objects, { id: "o-lamp", actorId: "lamp", tracks: [
      { id: "t-lamp", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("l0", 0, { x: 0, y: 0, z: 0 })] },
    ] }] });
    function Row() {
      return <output data-testid="row">{useSceneTools().timelineRowId ?? "none"}</output>;
    }
    const tree = () => <KeybindProvider><SceneToolsProvider><SelectClip id="intro" /><Row /><TimelinePanel {...panel} /></SceneToolsProvider></KeybindProvider>;
    const view = render(tree());
    const press = (init: KeyboardEventInit) => {
      const lanes = screen.getByTestId("keyframe-timeline-lanes");
      act(() => lanes.focus());
      fireEvent.keyDown(lanes, init);
      view.rerender(tree());
    };
    const counts = () => Object.fromEntries(clipOf(harness.scene as SerializedScene).objects.flatMap((object) => object.tracks.map((track) => [track.id, track.keys.length])));
    const chooseDoorKeys = () => {
      fireEvent.contextMenu(screen.getByTestId("timeline-row-t-loc"));
      fireEvent.click(screen.getByTestId("timeline-row-menu-select-keys"));
    };
    fireEvent.click(screen.getByTestId("timeline-row-o-lamp"));
    expect(screen.getByTestId("row").textContent).toBe("o-lamp");
    chooseDoorKeys();
    expect(screen.getByTestId("row").textContent).toBe("none");
    // The Curves view shows the keys' track.
    fireEvent.click(screen.getByTestId("timeline-view-curves"));
    expect(screen.getByTestId("tree-row-t-loc").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByTestId("timeline-view-keys"));
    act(() => { fireEvent.click(screen.getByTestId("timeline-go-end")); });
    press({ key: "k", code: "KeyK" });
    expect(counts()).toEqual({ "t-loc": 3, "t-lamp": 1 });
    // The first Delete takes the keys; a second has nothing left to take.
    press({ key: "Delete", code: "Delete" });
    const left = counts();
    press({ key: "Delete", code: "Delete" });
    expect(counts()).toEqual(left);
    expect(clipOf(harness.scene as SerializedScene).objects.map((object) => object.id)).toEqual(["o-door", "o-lamp"]);
  });

  it("hands the selection from the keys to a row, or to the clip, that is chosen after them", () => {
    harness.scene = sceneWith({ ...animated(), objects: [...animated().objects, { id: "o-lamp", actorId: "lamp", tracks: [] }] });
    const chosen = () => screen.getByTestId("inspected").textContent;
    // What the Inspector shows: the selected keys before the row, and the clip with neither.
    function Inspected() {
      const { timelineKeySelection, timelineRowId, setTimelineClipId } = useSceneTools();
      return <button data-testid="inspected" onClick={() => setTimelineClipId("intro")}>{timelineKeySelection.size ? `${timelineKeySelection.size} keys` : timelineRowId ?? "clip"}</button>;
    }
    render(<KeybindProvider><SceneToolsProvider><SelectClip id="intro" /><Inspected /><TimelinePanel {...panel} /></SceneToolsProvider></KeybindProvider>);
    const selectKeys = () => {
      fireEvent.contextMenu(screen.getByTestId("timeline-row-o-door"));
      fireEvent.click(screen.getByTestId("timeline-row-menu-select-keys"));
      expect(chosen()).toBe("2 keys");
    };
    const remove = () => {
      const lanes = screen.getByTestId("keyframe-timeline-lanes");
      act(() => lanes.focus());
      fireEvent.keyDown(lanes, { key: "Delete", code: "Delete" });
    };
    // Clips choosing the clip that already shows.
    selectKeys();
    fireEvent.click(screen.getByTestId("inspected"));
    expect(chosen()).toBe("clip");
    remove();
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    // A track in the Curves view.
    selectKeys();
    fireEvent.click(screen.getByTestId("timeline-view-curves"));
    const curve = screen.getByTestId("tree-row-t-loc");
    act(() => dispatchPointerEvent(curve, "pointerdown", { clientX: 10, clientY: 10 }));
    act(() => dispatchPointerEvent(curve, "pointerup", { clientX: 10, clientY: 10 }));
    expect(chosen()).toBe("t-loc");
    fireEvent.click(screen.getByTestId("timeline-view-keys"));
    // An actor's row: Delete then takes the actor out of the clip and leaves the keys chosen before it.
    selectKeys();
    fireEvent.click(screen.getByTestId("timeline-row-o-lamp"));
    expect(chosen()).toBe("o-lamp");
    remove();
    expect(lastClip().objects.map((object) => [object.id, object.tracks.map((track) => track.keys.length)])).toEqual([["o-door", [2]]]);
  });

  it("cuts the selected keys with Mod+X in one change, pastes them back at the playhead, and leaves Mod+X to a text field", () => {
    harness.scene = sceneWith(animated());
    const view = renderPanel();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-o-door"));
    fireEvent.click(screen.getByTestId("timeline-row-menu-select-keys"));
    const field = screen.getByRole("textbox", { name: "Playhead Time" });
    act(() => field.focus());
    fireEvent.keyDown(field, { key: "x", code: "KeyX", ctrlKey: true });
    expect(harness.applySceneChange).not.toHaveBeenCalled();

    const lanes = screen.getByTestId("keyframe-timeline-lanes");
    act(() => lanes.focus());
    fireEvent.keyDown(lanes, { key: "x", code: "KeyX", ctrlKey: true });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(lastClip().objects[0]!.tracks[0]!.keys).toEqual([]);

    view.refresh();
    fireEvent.keyDown(lanes, { key: "v", code: "KeyV", ctrlKey: true });
    expect(lastClip().objects[0]!.tracks[0]!.keys.map((entry) => [entry.Time, entry.Value])).toEqual([
      [0, { x: 0, y: 0, z: 0 }], [2, { x: 4, y: 0, z: 0 }],
    ]);
  });

  it("selects a row's actor in the viewport and Outliner from the row menu", () => {
    harness.scene = sceneWith(animated());
    harness.selectActor.mockClear();
    renderPanel();
    fireEvent.contextMenu(screen.getByTestId("timeline-row-t-loc"));
    const item = screen.getByTestId("timeline-row-menu-reveal");
    expect(item.textContent).toContain("Select in Viewport and Outliner");
    fireEvent.click(item);
    expect(harness.selectActor).toHaveBeenCalledWith("door");
  });

  it("keys an unkeyed change from the amber key button, and moving the playhead discards one", () => {
    harness.scene = sceneWith(animated());
    let tools: ReturnType<typeof useSceneTools> | null = null;
    function Probe() {
      tools = useSceneTools();
      return null;
    }
    const view = render(<KeybindProvider><SceneToolsProvider><SelectClip id="intro" /><Probe /><TimelinePanel {...panel} /></SceneToolsProvider></KeybindProvider>);
    act(() => tools!.setTimelineUnkeyed(new Map([["t-loc", { x: 9, y: 0, z: 0 }]])));
    const button = screen.getByTestId("timeline-key-toggle-t-loc");
    expect(button.getAttribute("data-unkeyed")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("Key Change on Location");
    fireEvent.click(button);
    expect(lastClip().objects[0]!.tracks[0]!.keys.find((entry) => entry.Time === 0)!.Value).toEqual({ x: 9, y: 0, z: 0 });
    expect(tools!.timelineUnkeyed.size).toBe(0);

    act(() => tools!.setTimelineUnkeyed(new Map([["t-loc", { x: 7, y: 0, z: 0 }]])));
    fireEvent.click(screen.getByTestId("timeline-next-key"));
    expect(tools!.timelineUnkeyed.size).toBe(0);

    fireEvent.click(screen.getByTestId("timeline-auto-key"));
    expect(tools!.timelineAutoKey).toBe(true);
    view.unmount();
  });

  it("shows the selected track's curves in the Curves view", () => {
    harness.scene = sceneWith(animated());
    renderPanel();
    fireEvent.click(screen.getByTestId("timeline-view-curves"));
    const curves = screen.getByTestId("timeline-curves");
    expect(within(curves).getByText("Choose a track to edit its curves.")).toBeTruthy();
    expect(within(curves).getByText("Door › Location")).toBeTruthy();
    // The track selected in the Keys view shows its curves.
    fireEvent.click(screen.getByTestId("timeline-view-keys"));
    fireEvent.click(screen.getByTestId("timeline-row-t-loc"));
    fireEvent.click(screen.getByTestId("timeline-view-curves"));
    expect(screen.getByTestId("timeline-curve-key-0-x")).toBeTruthy();
    expect(screen.getByTestId("timeline-curve-key-1-x")).toBeTruthy();
    // The shared curve editor's ends are fixed for a clip.
    expect(screen.queryByTestId("timeline-curve-before")).toBeNull();
    fireEvent.click(screen.getByTestId("timeline-view-keys"));
    expect(screen.getByTestId("keyframe-timeline-lanes")).toBeTruthy();
  });
});

it("takes no edit of a read-only clip, whose keys can still be selected", async () => {
  harness.scene = sceneWith(animated());
  render(<ReadOnlyEditor><SceneToolsProvider><SelectClip id="intro" /><TimelinePanel {...panel} /></SceneToolsProvider></ReadOnlyEditor>);
  await tryEveryCommand();
  expect(harness.applySceneChange).not.toHaveBeenCalled();
  expect((screen.getByTestId("timeline-length") as HTMLInputElement).disabled).toBe(true);
}, 15_000);

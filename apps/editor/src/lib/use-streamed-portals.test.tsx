import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, type SerializedScene } from "@haptic/core";
import { useStreamedPortals } from "./use-streamed-portals";

const harness = vi.hoisted(() => ({
  open: [] as Array<{ path: string; content: unknown }>,
  load: vi.fn<(kind: string, path: string) => Promise<unknown>>(),
  registry: { getByGuid: (guid: string) => guid === "gone" ? undefined : { path: `${guid}.scene.hasset`, header: { guid, type: "Scene", name: guid } }, list: () => [] },
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: harness.open.map(({ path, content }) => ({ id: `scene:${path}`, ref: { kind: "scene" as const, path, label: path }, content, layout: null, dirty: true })) as never,
  loadAssetDocument: harness.load as never,
  assetRegistry: harness.registry as never,
})));
afterEach(() => { cleanup(); harness.open = []; harness.load.mockReset(); });

const scene = (...actors: SerializedScene["actors"]): SerializedScene => ({ ...createDefaultScene(), actors });
const stream = (id: string, sceneGuid: string) => createActor(id, id, { classId: "SceneStreamingActor", components: [{ id: `${id}-stream`, classId: "SceneStreamingComponent", properties: { sceneGuid } }] });
const main = scene(stream("a", "cave"), stream("b", "gone"), stream("c", "forest"));
const names = new Map([["a", "Cave Stream"], ["b", "B"], ["c", "C"]]);

it("reads only the Scenes it is asked for, and says which is still being read or is not there", async () => {
  let finish!: (content: unknown) => void;
  harness.load.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const wanted = new Set(["a", "b"]), { result } = renderHook(() => useStreamedPortals(main, names, wanted));
  expect([result.current.lookup("a"), result.current.lookup("b"), result.current.lookup("c")]).toEqual(["reading", null, null]);
  await act(async () => finish(scene(createActor("door", "Door"))));
  await waitFor(() => expect(result.current.sources).toMatchObject([{ streamingActorId: "a", name: "Cave Stream", actors: [{ id: "door" }] }]));
  expect(harness.load.mock.calls).toEqual([["scene", "cave.scene.hasset"]]);
});

it("takes a Scene that is open as it is open", () => {
  harness.open = [{ path: "cave.scene.hasset", content: scene(createActor("new", "New Door")) }];
  const wanted = new Set(["a"]), { result } = renderHook(() => useStreamedPortals(main, names, wanted));
  expect(result.current.sources.map((source) => source.names.get("new"))).toEqual(["New Door"]);
  expect(harness.load).not.toHaveBeenCalled();
});

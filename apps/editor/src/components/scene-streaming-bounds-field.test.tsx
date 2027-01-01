import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createMeshComponent, normalizeSceneStreamingProperties, type SerializedScene } from "@haptic/core";
import { SceneStreamingBoundsField } from "./scene-streaming-bounds-field";

const harness = vi.hoisted(() => ({
  scenes: {} as Record<string, unknown>,
  open: [] as Array<{ path: string; content: unknown }>,
  loadAssetDocument: vi.fn<(kind: string, path: string) => Promise<unknown>>(),
  registry: { getByGuid: (guid: string) => ({ path: `${guid}.scene.hasset`, header: { guid, type: "Scene", name: guid } }), list: () => [] },
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: harness.open.map(({ path, content }) => ({ id: `scene:${path}`, ref: { kind: "scene" as const, path, label: path }, content, layout: null, dirty: true })) as never,
  loadAssetDocument: harness.loadAssetDocument as never,
  assetRegistry: harness.registry as never,
})));

/** A Scene with one box of 150 at `x`. */
const room = (x: number): SerializedScene => ({ ...createDefaultScene(), actors: [createActor("box", "Box", {
  transform: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [createMeshComponent("mesh", "box")] })] });
const fitted = (x: number) => ({ boundsCenter: [x, 0, 0], boundsSize: [150, 150, 150], boundsEdited: false });

function field(start: Record<string, unknown>) {
  let properties: Record<string, unknown> = { ...normalizeSceneStreamingProperties({ autoLoad: true, ...start }) };
  const onFit = vi.fn((bounds: Record<string, unknown>) => { properties = { ...properties, ...bounds }; show(); });
  const element = () => <SceneStreamingBoundsField componentId="stream" properties={properties} onFit={onFit} />;
  const view = render(element());
  const show = () => view.rerender(element());
  return { onFit, set: (next: Record<string, unknown>) => { properties = { ...properties, ...next }; show(); }, unmount: view.unmount };
}
const button = () => screen.getByRole("button", { name: "Fit Bounds to Target Scene" });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  harness.scenes = { "cave.scene.hasset": room(1000), "forest.scene.hasset": room(2000), "void.scene.hasset": { ...createDefaultScene(), actors: [] } };
  harness.open = [];
  harness.loadAssetDocument.mockReset().mockImplementation(async (_kind, path) => harness.scenes[path] ?? null);
});
afterEach(cleanup);

describe("Fit Bounds to Target Scene", () => {
  it("writes the box around the Target Scene's content as one edit, also over a box the author set", async () => {
    const { onFit } = field({ sceneGuid: "cave", boundsSize: [5, 5, 5], boundsEdited: true });
    await settle();
    expect(onFit).not.toHaveBeenCalled();
    fireEvent.click(button());
    await waitFor(() => expect(onFit).toHaveBeenCalledTimes(1));
    expect(onFit).toHaveBeenCalledWith(fitted(1000));
  });

  it("measures a Target Scene that is open as it is open", async () => {
    harness.open = [{ path: "cave.scene.hasset", content: room(7000) }];
    const { onFit } = field({ sceneGuid: "cave" });
    fireEvent.click(button());
    await waitFor(() => expect(onFit).toHaveBeenCalledWith(fitted(7000)));
    expect(harness.loadAssetDocument).not.toHaveBeenCalled();
  });

  it("needs a Target Scene, says when that holds nothing to measure, and shows with Auto Load on only", async () => {
    const { onFit, set } = field({});
    expect(button()).toHaveProperty("disabled", true);
    set({ sceneGuid: "void", boundsEdited: true });
    fireEvent.click(button());
    expect(await screen.findByText("Nothing in the Target Scene has a size.")).toBeTruthy();
    expect(onFit).not.toHaveBeenCalled();
    set({ autoLoad: false });
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("choosing a Target Scene", () => {
  it.each([true, false])("fits the box by itself until the author edits it (Auto Load on: %s)", async (autoLoad) => {
    const { onFit, set } = field({ autoLoad });
    set({ sceneGuid: "cave" });
    await waitFor(() => expect(onFit).toHaveBeenLastCalledWith(fitted(1000)));
    // Fitted is not edited: another one fits again.
    set({ sceneGuid: "forest" });
    await waitFor(() => expect(onFit).toHaveBeenLastCalledWith(fitted(2000)));
    set({ boundsSize: [9, 9, 9], boundsEdited: true });
    set({ sceneGuid: "cave" });
    await settle();
    expect(onFit).toHaveBeenCalledTimes(2);
  });

  it("writes nothing for an unchanged box, a choice that was replaced meanwhile, or a closed card", async () => {
    const { onFit, set, unmount } = field({ ...fitted(1000) });
    set({ sceneGuid: "cave" });
    await settle();
    expect(onFit).not.toHaveBeenCalled();
    const answers: Record<string, () => void> = {};
    harness.loadAssetDocument.mockImplementation((_kind, path) => new Promise((resolve) => { answers[path] = () => resolve(harness.scenes[path]); }));
    set({ sceneGuid: "forest" });
    set({ sceneGuid: "void" });
    answers["forest.scene.hasset"]!();
    await settle();
    expect(onFit).not.toHaveBeenCalled();
    set({ sceneGuid: "forest" });
    unmount();
    answers["forest.scene.hasset"]!();
    await settle();
    expect(onFit).not.toHaveBeenCalled();
  });
});

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDefaultScene, type SerializedScene } from "@haptic/core";
import { useNavigationPreview } from "./use-navigation-preview";

interface Started { builds: { scene: SerializedScene; answer: (bytes: Uint8Array | null) => void; fail: (error: Error) => void }[]; ended: number }
const workers = vi.hoisted(() => [] as unknown[]) as Started[];
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  collectEditorTilemapContent: async () => ({ tilemaps: new Map(), tilesets: new Map() }), collectEditorSpritePayloads: async () => new Map(), readAssetChunk: async () => null,
})));
vi.mock("../services/navigation-preview-host", () => ({ createNavigationPreviewHost: () => {
  const started: Started = { builds: [], ended: 0 };
  workers.push(started);
  return {
    build: ({ scene }: { scene: SerializedScene }) => new Promise<Uint8Array | null>((answer, fail) => { started.builds.push({ scene, answer, fail }); }),
    terminate: () => { started.ended += 1; },
  };
} }));

beforeEach(() => { vi.useFakeTimers(); workers.length = 0; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const errors = vi.fn(), rest = () => act(() => vi.advanceTimersByTimeAsync(500));
const show = (scene: SerializedScene | null) => renderHook((props: { scene: SerializedScene | null }) => useNavigationPreview(props.scene, errors), { initialProps: { scene } });
const ended = () => workers.map((worker) => worker.ended);

it("ends its worker when the panel closes, whatever it is building", async () => {
  const shown = show(createDefaultScene());
  await rest();
  expect([workers.length, workers[0]!.builds.length, ended()]).toEqual([1, 1, [0]]);
  shown.unmount();
  expect(ended()).toEqual([1]);
});

it("starts no worker for a panel that closes before the Scene has rested", async () => {
  show(createDefaultScene()).unmount();
  await rest();
  expect(workers).toEqual([]);
});

it("keeps its worker over an edit, drops the answer to the Scene before it, and ends the worker with the last Scene it is for", async () => {
  const shown = show(createDefaultScene()), next = createDefaultScene();
  await rest();
  shown.rerender({ scene: next });
  await act(async () => { workers[0]!.builds[0]!.answer(new Uint8Array([1])); });
  expect(shown.result.current).toBeNull();
  await rest();
  expect([workers.length, workers[0]!.builds[1]!.scene]).toEqual([1, next]);
  await act(async () => { workers[0]!.builds[1]!.answer(new Uint8Array([2])); });
  expect(shown.result.current).toEqual(new Uint8Array([2]));
  // Another Scene without a Dynamic NavMesh, or Show Navmesh turned off.
  shown.rerender({ scene: null });
  expect([ended(), shown.result.current]).toEqual([[1], null]);
});

it("starts another worker after one that failed", async () => {
  const shown = show(createDefaultScene());
  await rest();
  await act(async () => { workers[0]!.builds[0]!.fail(new Error("did not load")); });
  expect([ended(), errors.mock.calls.length]).toEqual([[1], 1]);
  shown.rerender({ scene: createDefaultScene() });
  await rest();
  expect([workers.length, workers[1]!.builds.length]).toEqual([2, 1]);
});

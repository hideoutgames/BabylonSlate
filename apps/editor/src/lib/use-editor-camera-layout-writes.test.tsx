import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EditorCameraActivity } from "../services/document-service";
import { EDITOR_CAMERA_WRITE_DELAY_MS, useEditorCameraLayoutWrites } from "./use-editor-camera-layout-writes";

const documents = vi.hoisted(() => ({
  listeners: new Set<(activity: "moved" | "released") => void>(),
  writeEditorCameras: vi.fn(async () => {}),
  subscribeEditorCameraActivity: (listener: (activity: "moved" | "released") => void) => {
    documents.listeners.add(listener);
    return () => documents.listeners.delete(listener);
  },
}));
const play = vi.hoisted(() => ({ playing: false, preparing: false }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => documents));
vi.mock("../context/play-context", () => ({ usePlay: () => play }));

function report(activity: EditorCameraActivity) {
  act(() => { for (const listener of documents.listeners) listener(activity); });
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  documents.writeEditorCameras.mockClear();
  play.playing = false;
  play.preparing = false;
});

it("writes once, a few seconds after the camera last moved", () => {
  renderHook(() => useEditorCameraLayoutWrites());
  report("moved");
  act(() => vi.advanceTimersByTime(EDITOR_CAMERA_WRITE_DELAY_MS - 1));
  report("moved");
  act(() => vi.advanceTimersByTime(EDITOR_CAMERA_WRITE_DELAY_MS - 1));
  expect(documents.writeEditorCameras).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(documents.writeEditorCameras).toHaveBeenCalledOnce();
});

it("writes at once when a viewport releases its camera, and drops the waiting moved write", () => {
  renderHook(() => useEditorCameraLayoutWrites());
  report("moved");
  report("released");
  expect(documents.writeEditorCameras).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(EDITOR_CAMERA_WRITE_DELAY_MS));
  expect(documents.writeEditorCameras).toHaveBeenCalledOnce();
});

it("writes nothing while the page hides or unloads, where a cut write would truncate the file", () => {
  renderHook(() => useEditorCameraLayoutWrites());
  report("moved");
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  } finally { visibility.mockRestore(); }
  expect(documents.writeEditorCameras).not.toHaveBeenCalled();
});

it.each([["playing"], ["preparing"]] as const)("starts no write while Play is %s", (state) => {
  play[state] = true;
  renderHook(() => useEditorCameraLayoutWrites());
  report("moved");
  act(() => vi.advanceTimersByTime(EDITOR_CAMERA_WRITE_DELAY_MS));
  report("released");
  expect(documents.writeEditorCameras).not.toHaveBeenCalled();
});

it("stops listening when unmounted", () => {
  const { unmount } = renderHook(() => useEditorCameraLayoutWrites());
  report("moved");
  unmount();
  act(() => vi.advanceTimersByTime(EDITOR_CAMERA_WRITE_DELAY_MS));
  expect(documents.writeEditorCameras).not.toHaveBeenCalled();
  expect(documents.listeners.size).toBe(0);
});

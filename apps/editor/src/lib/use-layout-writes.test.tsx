import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LayoutActivity } from "../services/document-service";
import { LAYOUT_WRITE_DELAY_MS, useLayoutWrites } from "./use-layout-writes";

const documents = vi.hoisted(() => ({
  listeners: new Set<(activity: "changed" | "released") => void>(),
  writeLayout: vi.fn(async () => {}),
  subscribeLayoutActivity: (listener: (activity: "changed" | "released") => void) => {
    documents.listeners.add(listener);
    return () => documents.listeners.delete(listener);
  },
}));
const play = vi.hoisted(() => ({ playing: false, preparing: false }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => documents));
vi.mock("../context/play-context", () => ({ usePlay: () => play }));

function report(activity: LayoutActivity) {
  act(() => { for (const listener of documents.listeners) listener(activity); });
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  documents.writeLayout.mockClear();
  play.playing = false;
  play.preparing = false;
});

it("writes once, a few seconds after the last change", () => {
  renderHook(() => useLayoutWrites());
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 1));
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS - 1));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it("writes at once when a viewport releases its camera, and drops the waiting moved write", () => {
  renderHook(() => useLayoutWrites());
  report("changed");
  report("released");
  expect(documents.writeLayout).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it("writes nothing while the page hides or unloads, where a cut write would truncate the file", () => {
  renderHook(() => useLayoutWrites());
  report("changed");
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  } finally { visibility.mockRestore(); }
  expect(documents.writeLayout).not.toHaveBeenCalled();
});

it.each([["playing"], ["preparing"]] as const)("starts no write while Play is %s", (state) => {
  play[state] = true;
  renderHook(() => useLayoutWrites());
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  report("released");
  expect(documents.writeLayout).not.toHaveBeenCalled();
});

it("stops listening when unmounted", () => {
  const { unmount } = renderHook(() => useLayoutWrites());
  report("changed");
  unmount();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  expect(documents.listeners.size).toBe(0);
});

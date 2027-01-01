import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LayoutActivity } from "../services/document-service";
import { LAYOUT_WRITE_DELAY_MS, useLayoutWrites } from "./use-layout-writes";

const documents = vi.hoisted(() => ({
  listeners: new Set<(activity: "changed" | "released") => void>(),
  writeLayout: vi.fn(async () => true),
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

it.each([
  ["a pointer is held", (type: "start" | "end") => new PointerEvent(type === "start" ? "pointerdown" : "pointerup", { pointerId: 4, buttons: type === "start" ? 1 : 0 })],
  ["something is dragged", (type: "start" | "end") => new Event(type === "start" ? "dragstart" : "dragend", { bubbles: true })],
] as const)("writes nothing while %s, and once a few seconds after", (_what, event) => {
  renderHook(() => useLayoutWrites());
  act(() => { document.body.dispatchEvent(event("start")); window.dispatchEvent(event("start")); });
  for (let moved = 0; moved < 20; moved += 1) { report("changed"); act(() => vi.advanceTimersByTime(50)); }
  // Held still for longer than a write waits.
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS * 3));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  act(() => { document.body.dispatchEvent(event("end")); window.dispatchEvent(event("end")); });
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS * 3));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it("does not wait for a pointer let go outside the window", () => {
  renderHook(() => useLayoutWrites());
  act(() => { window.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, buttons: 1 })); });
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, buttons: 0 })); });
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it.each<[string, () => void]>([
  ["the window loses focus", () => window.dispatchEvent(new Event("blur"))],
  ["the page is hidden", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try { document.dispatchEvent(new Event("visibilitychange")); } finally { hidden.mockRestore(); }
  }],
  ["its capture is lost", () => window.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 7, pointerType: "touch" }))],
  ["a new first finger goes down and up", () => {
    window.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 8, pointerType: "touch", isPrimary: true, buttons: 1 }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 8, pointerType: "touch", isPrimary: true }));
  }],
])("writes again after a finger whose release is never heard, once %s", (_what, lose) => {
  renderHook(() => useLayoutWrites());
  act(() => { window.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 7, pointerType: "touch", isPrimary: true, buttons: 1 })); });
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  act(lose);
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it("writes again after a drag whose end is never heard: its element left the page, or the pointer moves freely", () => {
  renderHook(() => useLayoutWrites());
  const drag = () => {
    const tab = document.body.appendChild(document.createElement("div"));
    act(() => { tab.dispatchEvent(new Event("dragstart", { bubbles: true })); });
    return tab;
  };
  drag().remove();
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
  const tab = drag();
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
  tab.remove();
  act(() => { window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, buttons: 0 })); });
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledTimes(2);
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

it.each([["playing"], ["preparing"]] as const)("starts no write while Play is %s, and writes what came due then afterwards", (state) => {
  play[state] = true;
  const { rerender } = renderHook(() => useLayoutWrites());
  report("changed");
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  report("released");
  expect(documents.writeLayout).not.toHaveBeenCalled();
  play[state] = false;
  rerender();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
  // Nothing waits any more: another Play brings no write of its own.
  play[state] = true;
  rerender();
  play[state] = false;
  rerender();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledOnce();
});

it("tries again while the project's writes are blocked", async () => {
  documents.writeLayout.mockResolvedValueOnce(false);
  renderHook(() => useLayoutWrites());
  report("released");
  await act(async () => {});
  await act(() => vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS * 3));
  expect(documents.writeLayout).toHaveBeenCalledTimes(2);
});

it("stops listening when unmounted", () => {
  const { unmount } = renderHook(() => useLayoutWrites());
  report("changed");
  unmount();
  act(() => vi.advanceTimersByTime(LAYOUT_WRITE_DELAY_MS));
  expect(documents.writeLayout).not.toHaveBeenCalled();
  expect(documents.listeners.size).toBe(0);
});

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dispatchPointerEvent } from "./test-support/pointer-events";
import { usePanZoomSurface } from "./use-pan-zoom-surface";

function Surface() {
  const { surfaceRef, surfaceProps, view } = usePanZoomSurface({ content: { width: 100, height: 100 }, base: "actual" });
  return <div ref={surfaceRef} {...surfaceProps} data-testid="surface">{JSON.stringify(view)}</div>;
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("pans with the next finger after one whose release the page never heard, instead of pinching", () => {
  render(<Surface />);
  const surface = screen.getByTestId("surface");
  const view = () => JSON.parse(surface.textContent!) as { x: number; y: number };
  const start = view();
  const touch = (type: "pointerdown" | "pointermove", pointerId: number, clientX: number, isPrimary = true) =>
    act(() => dispatchPointerEvent(surface, type, { pointerId, isPrimary, clientX, clientY: 50 }));
  touch("pointerdown", 1, 10);
  touch("pointerdown", 2, 100);
  touch("pointermove", 2, 140);
  expect(view()).toEqual({ ...start, x: start.x + 40 });
  // A second finger down with it still pinches.
  touch("pointerdown", 3, 180, false);
  touch("pointermove", 3, 200, false);
  expect(view()).not.toMatchObject({ scale: (start as unknown as { scale: number }).scale });
});

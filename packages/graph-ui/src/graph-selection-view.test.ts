import { describe, expect, it } from "vitest";
import { panForSmallerView, SELECTION_VIEW_MARGIN } from "./graph-selection-view";

const view = { x: 0, y: 0, zoom: 1 };
const before = { width: 800, height: 500 };
const shorter = { width: 800, height: 370 };
const none = { x: 0, y: 0 };

describe("panForSmallerView", () => {
  it("pans a selected node that a window opening below would cover just into view", () => {
    // Its end stood at 480 of 500; it ends the margin above the new edge at 370.
    expect(panForSmallerView([{ x: 100, y: 340, width: 160, height: 140 }], view, before, shorter))
      .toEqual({ x: 0, y: 480 + SELECTION_VIEW_MARGIN - 370 });
    // Placed by pan and zoom: 40 + 200 * 1.5 to 40 + 290 * 1.5.
    expect(panForSmallerView([{ x: 0, y: 200, width: 100, height: 90 }], { x: 10, y: 40, zoom: 1.5 }, before, shorter))
      .toEqual({ x: 0, y: 475 + SELECTION_VIEW_MARGIN - 370 });
  });

  it("moves nothing for a selection that still shows, was out of view, or a graph that grew", () => {
    expect(panForSmallerView([{ x: 100, y: 100, width: 160, height: 140 }], view, before, shorter)).toEqual(none);
    expect(panForSmallerView([{ x: 100, y: 520, width: 160, height: 140 }], view, before, shorter)).toEqual(none);
    expect(panForSmallerView([], view, before, shorter)).toEqual(none);
    expect(panForSmallerView([{ x: 100, y: 340, width: 160, height: 140 }], view, shorter, before)).toEqual(none);
  });

  it("keeps the start of a node taller than the view, and a wide selection where it is", () => {
    expect(panForSmallerView([{ x: 100, y: 60, width: 160, height: 430 }], view, before, shorter)).toEqual({ x: 0, y: 60 - SELECTION_VIEW_MARGIN });
    const everything = [{ x: 20, y: 10, width: 160, height: 90 }, { x: 600, y: 400, width: 160, height: 90 }, { x: 600, y: 4000, width: 160, height: 90 }];
    expect(panForSmallerView(everything, view, before, shorter)).toEqual(none);
  });

  it("does the same for a window that opens beside the graph", () => {
    expect(panForSmallerView([{ x: 500, y: 100, width: 200, height: 90 }], view, before, { width: 560, height: 500 }))
      .toEqual({ x: 700 + SELECTION_VIEW_MARGIN - 560, y: 0 });
  });
});

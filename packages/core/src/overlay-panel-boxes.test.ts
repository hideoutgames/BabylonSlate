import { describe, expect, it } from "vitest";
import {
  overlayGridTracks, overlayNextGridCell, overlayScaleBoxFactor, overlaySizeBoxExtent, overlayWrapLines, parseOverlayGridPanelProperties,
  parseOverlayScaleBoxProperties, parseOverlaySizeBoxProperties, parseOverlayUniformGridProperties, parseOverlayWrapBoxProperties,
} from "./overlay-panel-boxes";
import { overlaySlotInNextGridCell } from "./overlay-slot";

describe("Size Box extents", () => {
  it("takes the override, else the content clamped by Min and Max, Min winning a conflict", () => {
    expect(overlaySizeBoxExtent(3, 1.5, 4, 2)).toBe(1.5);
    expect(overlaySizeBoxExtent(3, undefined, undefined, undefined)).toBe(3);
    expect(overlaySizeBoxExtent(3, undefined, undefined, 2)).toBe(2);
    expect(overlaySizeBoxExtent(1, undefined, 2, undefined)).toBe(2);
    expect(overlaySizeBoxExtent(3, undefined, 4, 2)).toBe(4);
  });

  it("stores only the sizes that are set; a negative one (a script's -1) is unset", () => {
    expect(parseOverlaySizeBoxProperties({ widthOverride: 200, minDesiredHeight: 0, maxDesiredWidth: -100, heightOverride: "3" }))
      .toEqual({ widthOverride: 200, minDesiredHeight: 0 });
  });
});

describe("Scale Box factors", () => {
  const factor = (stretch: string, area: [number, number], desired: [number, number], extra: Record<string, unknown> = {}) =>
    overlayScaleBoxFactor(parseOverlayScaleBoxProperties({ stretch, ...extra }), area, desired);

  it("scales by the stretch rule", () => {
    // Area 4 × 2 for content 2 × 2: ratios 2 and 1.
    expect(factor("scaleToFit", [4, 2], [2, 2])).toEqual([1, 1]);
    expect(factor("scaleToFill", [4, 2], [2, 2])).toEqual([2, 2]);
    expect(factor("scaleToFitX", [4, 2], [2, 2])).toEqual([2, 2]);
    expect(factor("scaleToFitY", [4, 2], [2, 2])).toEqual([1, 1]);
    expect(factor("fill", [4, 2], [2, 2])).toEqual([2, 1]);
    expect(factor("none", [4, 2], [2, 2])).toEqual([1, 1]);
    expect(factor("userSpecified", [4, 2], [2, 2], { userSpecifiedScale: 0.5 })).toEqual([0.5, 0.5]);
    // An unknown rule is the default, Scale To Fit.
    expect(factor("stretchy", [1, 4], [2, 2])).toEqual([0.5, 0.5]);
  });

  it("limits the scale by the stretch direction", () => {
    expect(factor("scaleToFit", [8, 8], [2, 2], { stretchDirection: "downOnly" })).toEqual([1, 1]);
    expect(factor("scaleToFit", [1, 1], [2, 2], { stretchDirection: "downOnly" })).toEqual([0.5, 0.5]);
    expect(factor("scaleToFit", [1, 1], [2, 2], { stretchDirection: "upOnly" })).toEqual([1, 1]);
    expect(factor("scaleToFit", [8, 8], [2, 2], { stretchDirection: "upOnly" })).toEqual([4, 4]);
  });

  it("lets an axis without content take no part in a uniform fit", () => {
    expect(factor("scaleToFit", [4, 2], [2, 0])).toEqual([2, 2]);
    expect(factor("scaleToFill", [4, 2], [0, 1])).toEqual([2, 2]);
    expect(factor("fill", [4, 2], [0, 0])).toEqual([1, 1]);
  });
});

describe("Wrap Box lines", () => {
  it("breaks before the item that would overrun the wrap length, gaps counted", () => {
    // 2 + 1 + 2 = 5 fits; the third makes 8.
    expect(overlayWrapLines([2, 2, 2, 1], 5, 1)).toEqual([0, 2]);
    expect(overlayWrapLines([2, 2, 2, 1], 4.999, 1)).toEqual([0, 1, 2]);
  });

  it("puts an item longer than the wrap length alone on its line and makes one line without a length", () => {
    expect(overlayWrapLines([1, 9, 1], 3, 0)).toEqual([0, 1, 2]);
    expect(overlayWrapLines([1, 9, 1], Infinity, 0.5)).toEqual([0]);
    expect(overlayWrapLines([], 3, 0)).toEqual([]);
    expect(overlayWrapLines([1, 1], 0, 0)).toEqual([0, 1]);
  });

  it("defaults to horizontal lines with no Line Gap and no Wrap Size", () => {
    expect(parseOverlayWrapBoxProperties({})).toEqual({ orientation: "horizontal", lineGap: 0 });
    expect(parseOverlayWrapBoxProperties({ orientation: "vertical", lineGap: 20, wrapSize: 300 })).toEqual({ orientation: "vertical", lineGap: 20, wrapSize: 300 });
  });

  it("reads its stored pixels in layer units at the layer's Pixels Per Unit", () => {
    expect(parseOverlayWrapBoxProperties({ lineGap: 20, wrapSize: 300 }, 50)).toEqual({ orientation: "horizontal", lineGap: 0.4, wrapSize: 6 });
    expect(parseOverlaySizeBoxProperties({ widthOverride: 250, maxDesiredHeight: 50 }, 100)).toEqual({ widthOverride: 2.5, maxDesiredHeight: 0.5 });
    expect(parseOverlayUniformGridProperties({ minDesiredSlotWidth: 80, slotPaddingTop: 10 }, 50)).toMatchObject({ minDesiredSlotWidth: 1.6, slotPaddingTop: 0.2, slotPaddingLeft: 0 });
  });
});

describe("Grid Panel tracks", () => {
  it("sizes each track to its largest single-span item and keeps content sizes while measuring", () => {
    expect(overlayGridTracks(3, [0, 1], [{ start: 0, span: 1, size: 2 }, { start: 0, span: 1, size: 3 }, { start: 1, span: 1, size: 1 }])).toEqual([3, 1, 0]);
  });

  it("shares what a spanning item misses over its Auto tracks, or all its tracks when none is Auto", () => {
    const items = [{ start: 0, span: 1, size: 1 }, { start: 1, span: 1, size: 1 }, { start: 0, span: 2, size: 4 }];
    expect(overlayGridTracks(2, [0, 0], items)).toEqual([2, 2]);
    expect(overlayGridTracks(2, [0, 1], items)).toEqual([3, 1]);
    expect(overlayGridTracks(2, [1, 1], items)).toEqual([2, 2]);
    // A span that already fits adds nothing.
    expect(overlayGridTracks(2, [0, 0], [{ start: 0, span: 1, size: 3 }, { start: 0, span: 2, size: 2 }])).toEqual([3, 0]);
  });

  it("gives Fill tracks what Auto tracks leave by weight, or their content plus a share of the extra when content-sized", () => {
    const items = [{ start: 0, span: 1, size: 2 }, { start: 1, span: 1, size: 1 }, { start: 2, span: 1, size: 3 }];
    expect(overlayGridTracks(3, [0, 1, 3], items, 10)).toEqual([2, 2, 6]);
    expect(overlayGridTracks(3, [0, 1, 3], items, 10, true)).toEqual([2, 2, 6]);
    expect(overlayGridTracks(3, [0, 1, 1], items, 6, true)).toEqual([2, 1, 3]);
    // Without Fill tracks the extra space stays unused, and Auto tracks overflow a small one while Fill tracks get nothing.
    expect(overlayGridTracks(3, [], items, 10)).toEqual([2, 1, 3]);
    expect(overlayGridTracks(3, [0, 1, 1], items, 1)).toEqual([2, 0, 0]);
  });

  it("reads Column Fill and Row Fill as non-negative weights", () => {
    expect(parseOverlayGridPanelProperties({ columnFill: [1, -2, "x", 0.5], rowFill: "1" })).toEqual({ columnFill: [1, 0, 0, 0.5], rowFill: [] });
  });
});

describe("next grid cell", () => {
  it("fills free cells row by row, then grows towards a square", () => {
    const cells: Array<{ row: number; column: number }> = [];
    for (let index = 0; index < 6; index++) cells.push(overlayNextGridCell(cells));
    expect(cells).toEqual([{ row: 0, column: 0 }, { row: 0, column: 1 }, { row: 1, column: 0 }, { row: 1, column: 1 }, { row: 0, column: 2 }, { row: 1, column: 2 }]);
    expect(overlayNextGridCell([{ row: 0, column: 0 }, { row: 1, column: 1 }])).toEqual({ row: 0, column: 1 });
    expect(overlayNextGridCell([{ row: 0, column: 0 }], 3)).toEqual({ row: 0, column: 1 });
  });

  it("puts a child joining a grid in the next free cell, spans taken, and leaves other parents' slots alone", () => {
    const grid = { classId: "2DGridPanelComponent", properties: { columnFill: [0, 0] } };
    expect(overlaySlotInNextGridCell({ paddingLeft: 100, row: 5 }, grid, [{ columnSpan: 2 }])).toEqual({ paddingLeft: 100, row: 1 });
    expect(overlaySlotInNextGridCell(undefined, { classId: "2DUniformGridComponent" }, [undefined, { column: 1 }])).toEqual({ row: 1 });
    expect(overlaySlotInNextGridCell({ row: 2 }, { classId: "2DVerticalBoxComponent" }, [])).toEqual({ row: 2 });
    expect(overlaySlotInNextGridCell(undefined, undefined, [])).toBeUndefined();
  });
});

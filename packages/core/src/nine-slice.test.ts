import { describe, expect, it } from "vitest";
import {
  overlayNineSliceCells,
  overlayNineSliceSourceFractions,
  overlayPanelMarginToPx,
} from "./nine-slice";

describe("overlayNineSliceCells", () => {
  it("keeps 0.1 source-fraction corners at their 10 px and stretches the center on a 100 × 100 px dest", () => {
    const cells = overlayNineSliceCells({
      destWidth: 100,
      destHeight: 100,
      srcWidthPx: 100,
      srcHeightPx: 100,
      marginLeft: 0.1,
      marginRight: 0.1,
      marginTop: 0.1,
      marginBottom: 0.1,
    });
    expect(cells).toHaveLength(9);
    const center = cells[4]!;
    expect(center.width).toBeCloseTo(80);
    expect(center.height).toBeCloseTo(80);
    expect(center.u0).toBeCloseTo(0.1);
    // V = 0 is the source's top: the centre's bottom edge samples 0.9 and its top edge 0.1.
    expect(center.v0).toBeCloseTo(0.9);
    expect(center.u1).toBeCloseTo(0.9);
    expect(center.v1).toBeCloseTo(0.1);
    const topLeft = cells[6]!;
    expect(topLeft.width).toBeCloseTo(10);
    expect(topLeft.height).toBeCloseTo(10);
    expect(topLeft.u0).toBe(0);
    expect(topLeft.u1).toBeCloseTo(0.1);
  });

  it("keeps source UV splits independent of dest scale", () => {
    const cells = overlayNineSliceCells({
      destWidth: 400,
      destHeight: 200,
      srcWidthPx: 100,
      srcHeightPx: 100,
      marginLeft: 0.1,
      marginRight: 0.1,
      marginTop: 0.1,
      marginBottom: 0.1,
    });
    const center = cells[4]!;
    expect(center.u0).toBeCloseTo(0.1);
    expect(center.u1).toBeCloseTo(0.9);
    expect(center.v0).toBeCloseTo(0.9);
    expect(center.v1).toBeCloseTo(0.1);
    expect(center.width).toBeCloseTo(380);
    expect(center.height).toBeCloseTo(180);
  });

  it("samples the Top margin from the source's top (V = 0) and the Bottom margin from its bottom", () => {
    const cells = overlayNineSliceCells({
      destWidth: 100, destHeight: 100, srcWidthPx: 100, srcHeightPx: 100,
      marginLeft: 0, marginRight: 0, marginTop: 0.1, marginBottom: 0.3,
    });
    // Rows run bottom to top: the bottom row is the Bottom margin's 30 px, the top row the Top margin's 10 px.
    expect([cells[0]!.y, cells[0]!.height]).toEqual([-50, 30]);
    expect([cells[0]!.v0, cells[0]!.v1].map((v) => Math.round(v * 100) / 100)).toEqual([1, 0.7]);
    expect([cells[6]!.y, cells[6]!.height]).toEqual([40, 10]);
    expect([cells[6]!.v0, cells[6]!.v1].map((v) => Math.round(v * 100) / 100)).toEqual([0.1, 0]);
  });

  it("treats margins as 0-1 source fractions", () => {
    expect(overlayPanelMarginToPx(0.1, 100)).toBe(10);
    expect(overlayPanelMarginToPx(0.5, 50)).toBe(25);
    expect(overlayPanelMarginToPx(10, 100)).toBe(100);
    expect(overlayPanelMarginToPx(0, 100)).toBe(0);
  });

  it("scales source fractions when opposite margins exceed the image", () => {
    const splits = overlayNineSliceSourceFractions({
      srcWidthPx: 100,
      srcHeightPx: 100,
      marginLeft: 0.8,
      marginRight: 0.8,
      marginTop: 0.8,
      marginBottom: 0.8,
    });
    expect(splits.left).toBeCloseTo(0.5);
    expect(splits.right).toBeCloseTo(0.5);
    expect(splits.top).toBeCloseTo(0.5);
    expect(splits.bottom).toBeCloseTo(0.5);
  });

  it("maps 0-1 authored margins onto source UV fractions", () => {
    expect(
      overlayNineSliceSourceFractions({
        srcWidthPx: 100,
        srcHeightPx: 50,
        marginLeft: 0.1,
        marginRight: 0.2,
        marginTop: 0.1,
        marginBottom: 0.3,
      }),
    ).toEqual({
      left: 0.1,
      right: 0.8,
      top: 0.1,
      bottom: 0.7,
    });
  });

  it("squeezes whole corners when margins exceed the destination size", () => {
    const cells = overlayNineSliceCells({
      destWidth: 10,
      destHeight: 10,
      srcWidthPx: 100,
      srcHeightPx: 100,
      marginLeft: 0.4,
      marginRight: 0.4,
      marginTop: 0.4,
      marginBottom: 0.4,
    });
    const widths = cells.map((cell) => cell.width);
    expect(widths.reduce((sum, width) => sum + width, 0) / 3).toBeCloseTo(10);
    // The texture splits stay at the authored 40px corners rather than the shrunken size.
    const center = cells[4]!;
    expect(center.u0).toBeCloseTo(0.4);
    expect(center.u1).toBeCloseTo(0.6);
    expect(center.v0).toBeCloseTo(0.6);
    expect(center.v1).toBeCloseTo(0.4);
  });
});

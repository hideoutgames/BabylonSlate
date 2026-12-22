import { describe, expect, it } from "vitest";
import { arrowTarget } from "./arrow-target";

/** Entries by column, top to bottom, as a page of columns lists them; each is 180 × 28. */
const columns = (...heights: number[]) =>
  heights.flatMap((count, column) => Array.from({ length: count }, (_, row) => ({ left: column * 190, top: row * 28, width: 180, height: 28 })));

describe("arrowTarget", () => {
  it("moves within a column, then on to the next entry in order", () => {
    const boxes = columns(3, 2);
    expect(arrowTarget(boxes, 0, "ArrowDown")).toBe(1);
    expect(arrowTarget(boxes, 2, "ArrowDown")).toBe(3);
    expect(arrowTarget(boxes, 3, "ArrowUp")).toBe(2);
    expect(arrowTarget(boxes, 4, "ArrowDown")).toBe(4);
  });

  it("moves to the entry level with it in the next column, or the last one of a shorter column", () => {
    const boxes = columns(5, 2, 5);
    expect(arrowTarget(boxes, 1, "ArrowRight")).toBe(6);
    expect(arrowTarget(boxes, 4, "ArrowRight")).toBe(6);
    expect(arrowTarget(boxes, 8, "ArrowLeft")).toBe(6);
    expect(arrowTarget(boxes, 0, "ArrowLeft")).toBe(0);
  });

  it("moves by row and column through a grid of cards", () => {
    // Three across: 0 1 2 / 3 4.
    const boxes = Array.from({ length: 5 }, (_, index) => ({ left: (index % 3) * 110, top: Math.floor(index / 3) * 130, width: 100, height: 120 }));
    expect(arrowTarget(boxes, 1, "ArrowDown")).toBe(4);
    expect(arrowTarget(boxes, 4, "ArrowUp")).toBe(1);
    expect(arrowTarget(boxes, 3, "ArrowRight")).toBe(4);
  });

  it("starts at an end with nothing chosen, and has nowhere to go in an empty list", () => {
    expect(arrowTarget(columns(3), -1, "ArrowDown")).toBe(0);
    expect(arrowTarget(columns(3), -1, "ArrowUp")).toBe(2);
    expect(arrowTarget([], -1, "ArrowDown")).toBe(-1);
  });
});

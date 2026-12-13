import { describe, expect, it } from "vitest";
import {
  clampPointToRect,
  nonOverlappingOffset,
  pasteCascadeStep,
  pasteTranslation,
} from "./graph-paste-placement";

describe("pasteTranslation", () => {
  it("centres a single node on the target", () => {
    // Box 100..300 x 40..120, centre (200, 80); the target is (500, 350).
    expect(pasteTranslation([{ x: 100, y: 40, width: 200, height: 80 }], { x: 500, y: 350 })).toEqual({
      x: 300,
      y: 270,
    });
  });

  it("centres a group's whole box and keeps the nodes' layout", () => {
    const rects = [
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 400, y: 300, width: 100, height: 60 },
    ];
    // Box 0..500 x 0..360, centre (250, 180).
    const shift = pasteTranslation(rects, { x: 1000, y: -200 });
    expect(shift).toEqual({ x: 750, y: -380 });
    const moved = rects.map((rect) => ({ x: rect.x + shift.x, y: rect.y + shift.y }));
    expect(moved).toEqual([
      { x: 750, y: -380 },
      { x: 1150, y: -80 },
    ]);
  });

  it("moves by whole grid steps with Snapped Nodes", () => {
    // The exact move is (130, 70); on a 16 grid that rounds to (128, 64).
    expect(pasteTranslation([{ x: 0, y: 0, width: 100, height: 60 }], { x: 180, y: 100 }, 16)).toEqual({
      x: 128,
      y: 64,
    });
    expect(pasteTranslation([{ x: 0, y: 0, width: 100, height: 60 }], { x: 180, y: 100 }, 0)).toEqual({
      x: 130,
      y: 70,
    });
  });

  it("does not move an empty group", () => {
    expect(pasteTranslation([], { x: 10, y: 20 })).toEqual({ x: 0, y: 0 });
  });
});

describe("nonOverlappingOffset", () => {
  const existing = [{ position: { x: 100, y: 100 } }];

  it("steps a copy off the original from the first step by default", () => {
    expect(nonOverlappingOffset([{ x: 500, y: 500 }], existing)).toBe(40);
    expect(nonOverlappingOffset([{ x: 100, y: 100 }], existing)).toBe(40);
  });

  it("leaves a paste aimed at a free spot where it is, and cascades one on a taken spot", () => {
    expect(nonOverlappingOffset([{ x: 500, y: 500 }], existing, { start: 0 })).toBe(0);
    expect(nonOverlappingOffset([{ x: 100, y: 100 }], existing, { start: 0 })).toBe(40);
    const stacked = [...existing, { position: { x: 140, y: 140 } }];
    expect(nonOverlappingOffset([{ x: 100, y: 100 }], stacked, { start: 0 })).toBe(80);
    expect(nonOverlappingOffset([{ x: 100, y: 100 }], stacked, { start: 0, step: 48 })).toBe(96);
  });
});

describe("pasteCascadeStep", () => {
  it("is 40 flow units, or the whole grid steps nearest it", () => {
    expect(pasteCascadeStep()).toBe(40);
    expect(pasteCascadeStep(0)).toBe(40);
    expect(pasteCascadeStep(16)).toBe(48);
    expect(pasteCascadeStep(20)).toBe(40);
    expect(pasteCascadeStep(100)).toBe(100);
  });
});

describe("clampPointToRect", () => {
  const bounds = { left: 100, top: 50, right: 900, bottom: 650 };

  it("keeps a point inside the rectangle", () => {
    expect(clampPointToRect({ x: 300, y: 200 }, bounds)).toEqual({ x: 300, y: 200 });
  });

  it("moves a point outside to the closest point 16px inside each edge", () => {
    expect(clampPointToRect({ x: 5, y: 2000 }, bounds)).toEqual({ x: 116, y: 634 });
    expect(clampPointToRect({ x: 1200, y: -40 }, bounds)).toEqual({ x: 884, y: 66 });
    expect(clampPointToRect({ x: 105, y: 300 }, bounds)).toEqual({ x: 116, y: 300 });
  });

  it("uses the centre on an axis narrower than both insets", () => {
    expect(clampPointToRect({ x: 0, y: 0 }, { left: 0, top: 0, right: 20, bottom: 100 })).toEqual({ x: 10, y: 16 });
  });
});

import { describe, expect, it } from "vitest";
import { colliderShapeOutline2D, placedShape2DCollider, transformOutlines2D } from "./occluder-2d";

const rounded = (points: number[]) => points.map((value) => Math.round(value * 1000) / 1000 + 0);
const local = (position: [number, number], angleDeg: number, scale: [number, number]) => ({
  position: { x: position[0], y: position[1], z: 0 },
  rotation: { x: 0, y: 0, z: Math.sin((angleDeg * Math.PI) / 360), w: Math.cos((angleDeg * Math.PI) / 360) },
  scale: { x: scale[0], y: scale[1], z: 1 },
});

describe("colliderShapeOutline2D", () => {
  it("outlines a box around its centre", () => {
    expect(colliderShapeOutline2D({ kind: "box2d", halfExtents: { x: 1, y: 0.5 } })).toEqual({
      closed: true, points: [-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5],
    });
  });

  it("keeps a chain open unless it loops, and draws a circle as a closed ring", () => {
    const shapes = [
      colliderShapeOutline2D({ kind: "chain", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }),
      colliderShapeOutline2D({ kind: "chain", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], loop: true }),
      colliderShapeOutline2D({ kind: "circle", radius: 2 }),
    ];
    expect(shapes.map((shape) => shape?.closed)).toEqual([false, true, true]);
    expect(shapes[2]!.points.length).toBe(32);
    expect(rounded(shapes[2]!.points.slice(0, 2))).toEqual([2, 0]);
  });

  it("outlines nothing for a 3D shape or a degenerate chain", () => {
    expect(colliderShapeOutline2D({ kind: "box", halfExtents: { x: 1, y: 1, z: 1 } })).toBeNull();
    expect(colliderShapeOutline2D({ kind: "chain", points: [{ x: 0, y: 0 }] })).toBeNull();
  });
});

describe("transformOutlines2D", () => {
  it("scales, then turns about Z, then moves a component's outline into its owner's frame", () => {
    const [box] = transformOutlines2D([{ closed: true, points: [-1, -0.5, 1, -0.5, 1, 0.5, -1, 0.5] }], local([3, 1], 90, [1, 2]));
    expect(box!.closed).toBe(true);
    // Scaled to half extents (1, 1), then a quarter turn: (x, y) -> (-y, x), then moved by (3, 1).
    expect(rounded(box!.points)).toEqual([4, 0, 4, 2, 2, 2, 2, 0]);
  });
});

describe("placedShape2DCollider", () => {
  it("moves a circle's attachment to its centre through the component's rotation and scale", () => {
    const placed = placedShape2DCollider({ kind: "circle", center: { x: 1, y: 0 }, radius: 0.5 }, local([2, 0], 90, [2, 1]));
    expect(placed.shape).toEqual({ kind: "circle", radius: 0.5 });
    expect(rounded([placed.local.position.x, placed.local.position.y])).toEqual([2, 2]);
  });

  it("keeps polygon and chain points and the component's transform", () => {
    const transform = local([1, 1], 0, [1, 1]);
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(placedShape2DCollider({ kind: "polygon", points }, transform)).toEqual({ shape: { kind: "polygon", points }, local: transform });
    expect(placedShape2DCollider({ kind: "chain", points, loop: true }, transform).shape).toEqual({ kind: "chain", points, loop: true });
  });
});

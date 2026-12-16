import { describe, expect, it } from "vitest";
import {
  COLLISION_2D_POINT_LIMIT,
  COLLISION_2D_SHAPE_LIMIT,
  collision2DLightOutlines,
  collision2DPhysicsGeometry,
  collision2DShapeContains,
  duplicateCollision2DShape,
  flipCollision2D,
  fullCollision2DBlocks,
  insertCollision2DPoint,
  isFullCollision2DBox,
  moveCollision2DShape,
  nearestCollision2DEdge,
  parseCollision2D,
  removeCollision2DPoint,
  resizeCollision2DBox,
  spriteCollision2DFrame,
  type Collision2D,
  type Collision2DBox,
  type Collision2DShape,
} from "./collision-2d";

const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const roundPoints = (points: Array<{ x: number; y: number }>) => points.map((p) => ({ x: round(p.x), y: round(p.y) }));

describe("parseCollision2D", () => {
  it("keeps valid shapes in order, clamps them into the host and defaults Blocks", () => {
    expect(parseCollision2D([
      { kind: "box", x: -0.5, y: 0.25, width: 2, height: 0.5, blocks: "light" },
      { kind: "circle", x: 1.5, y: 0.5, radius: 0.25, blocks: "nonsense" },
      { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0 }], blocks: "physics" },
      { kind: "chain", points: [{ x: 0, y: 1 }, { x: 0, y: 1 }, { x: 1, y: 0 }], loop: true },
    ])).toEqual([
      { kind: "box", x: 0, y: 0.25, width: 1, height: 0.5, blocks: "light" },
      { kind: "circle", x: 1, y: 0.5, radius: 0.25, blocks: "physicsAndLight" },
      // The repeated closing point goes.
      { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], blocks: "physics" },
      // A repeated point goes; two points cannot loop.
      { kind: "chain", points: [{ x: 0, y: 1 }, { x: 1, y: 0 }], loop: false, blocks: "physicsAndLight" },
    ]);
  });

  it("drops degenerate, unknown and non-finite shapes and anything that is not a list", () => {
    expect(parseCollision2D([
      { kind: "box", x: 1, y: 0, width: 0.5, height: 1 },
      { kind: "circle", x: 0.5, y: 0.5, radius: 0 },
      { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }] },
      { kind: "chain", points: [{ x: 0, y: 0 }] },
      { kind: "box", x: Number.NaN, y: 0, width: 1, height: 1 },
      { kind: "capsule", x: 0, y: 0 },
      null,
    ])).toEqual([]);
    expect(parseCollision2D("full")).toEqual([]);
    expect(parseCollision2D({ x: 0, y: 0, width: 1, height: 1 })).toEqual([]);
  });

  it("caps shapes per host and points per shape", () => {
    const many = Array.from({ length: COLLISION_2D_SHAPE_LIMIT + 5 }, () => ({ kind: "circle", x: 0.5, y: 0.5, radius: 0.1 }));
    expect(parseCollision2D(many)).toHaveLength(COLLISION_2D_SHAPE_LIMIT);
    const points = Array.from({ length: COLLISION_2D_POINT_LIMIT + 10 }, (_, index) => ({ x: index / 100, y: (index % 2) / 2 }));
    const [chain] = parseCollision2D([{ kind: "chain", points }]);
    expect(chain?.kind === "chain" && chain.points.length).toBe(COLLISION_2D_POINT_LIMIT);
  });
});

describe("full-cell boxes", () => {
  it("recognises only a box over the whole host, and a list that is exactly one", () => {
    const full: Collision2DBox = { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "light" };
    expect(isFullCollision2DBox(full)).toBe(true);
    expect(isFullCollision2DBox({ ...full, width: 0.99 })).toBe(false);
    expect(fullCollision2DBlocks([full])).toBe("light");
    expect(fullCollision2DBlocks([full, full])).toBeNull();
    expect(fullCollision2DBlocks([])).toBeNull();
  });
});

describe("flipCollision2D", () => {
  const shapes: Collision2D = [
    { kind: "box", x: 0.1, y: 0.2, width: 0.3, height: 0.4, blocks: "physicsAndLight" },
    { kind: "circle", x: 0.25, y: 0.75, radius: 0.1, blocks: "light" },
    { kind: "chain", points: [{ x: 0, y: 0.25 }, { x: 0.5, y: 1 }], loop: false, blocks: "physics" },
  ];

  it("mirrors every shape across the host", () => {
    expect(flipCollision2D(shapes, true, false).map((shape) => JSON.parse(JSON.stringify(shape, (_, v) => typeof v === "number" ? round(v) : v)))).toEqual([
      { kind: "box", x: 0.6, y: 0.2, width: 0.3, height: 0.4, blocks: "physicsAndLight" },
      { kind: "circle", x: 0.75, y: 0.75, radius: 0.1, blocks: "light" },
      { kind: "chain", points: [{ x: 1, y: 0.25 }, { x: 0.5, y: 1 }], loop: false, blocks: "physics" },
    ]);
    expect(flipCollision2D(shapes, false, true).map((shape) => JSON.parse(JSON.stringify(shape, (_, v) => typeof v === "number" ? round(v) : v)))).toEqual([
      { kind: "box", x: 0.1, y: 0.4, width: 0.3, height: 0.4, blocks: "physicsAndLight" },
      { kind: "circle", x: 0.25, y: 0.25, radius: 0.1, blocks: "light" },
      { kind: "chain", points: [{ x: 0, y: 0.75 }, { x: 0.5, y: 0 }], loop: false, blocks: "physics" },
    ]);
  });

  it("returns an unflipped list as it is", () => {
    expect(flipCollision2D(shapes, false, undefined)).toBe(shapes);
  });
});

describe("conversion through a host frame", () => {
  // A 200 × 100 px image at 100 px per unit, its pivot at the bottom centre: the image spans x -1..1, y 0..1.
  const frame = spriteCollision2DFrame({ pivot: { x: 0.5, y: 1 }, pixelWidth: 200, pixelHeight: 100, pixelsPerUnit: 100 });

  it("places the image's top-left corner from its pivot", () => {
    expect(frame).toEqual({ x: -1, y: 1, width: 2, height: 1 });
  });

  it("gives physics a counter-clockwise box, a centred circle and the chain, and leaves Light Only shapes out", () => {
    const shapes: Collision2D = [
      { kind: "box", x: 0, y: 0.5, width: 0.5, height: 0.5, blocks: "physics" },
      { kind: "circle", x: 0.75, y: 0.5, radius: 0.1, blocks: "physicsAndLight" },
      { kind: "chain", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], loop: false, blocks: "physicsAndLight" },
      { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "light" },
    ];
    const geometry = collision2DPhysicsGeometry(shapes, frame);
    expect(geometry).toHaveLength(3);
    expect(geometry[0]!.kind).toBe("polygon");
    // The lower-left quarter: x -1..0, y 0..0.5, counter-clockwise from the bottom left.
    expect(roundPoints((geometry[0] as { points: Array<{ x: number; y: number }> }).points)).toEqual([
      { x: -1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0.5 }, { x: -1, y: 0.5 },
    ]);
    expect(geometry[1]).toEqual({ kind: "circle", center: { x: 0.5, y: 0.5 }, radius: 0.2 });
    expect(geometry[2]).toEqual({ kind: "chain", points: [{ x: -1, y: 1 }, { x: 1, y: 1 }], loop: false });
  });

  it("splits a concave polygon into convex triangles that cover its area", () => {
    // An L in host space; Y down, so the notch is at the top right.
    const shape: Collision2DShape = {
      kind: "polygon",
      points: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
      blocks: "physics",
    };
    const unit = { x: 0, y: 1, width: 1, height: 1 };
    const pieces = collision2DPhysicsGeometry([shape], unit);
    expect(pieces.length).toBe(4);
    let area = 0;
    for (const piece of pieces) {
      if (piece.kind !== "polygon") throw new Error("expected polygons");
      const [a, b, c] = piece.points as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      const twice = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      expect(twice).toBeGreaterThan(0);
      area += twice / 2;
    }
    expect(round(area)).toBe(0.75);
  });

  it("keeps a convex polygon whole", () => {
    const shape: Collision2DShape = { kind: "polygon", points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], blocks: "physicsAndLight" };
    expect(collision2DPhysicsGeometry([shape], { x: 0, y: 1, width: 1, height: 1 })).toEqual([
      { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }] },
    ]);
  });

  it("gives light closed outlines for solid shapes and an open one for an open chain, leaving Physics Only out", () => {
    const outlines = collision2DLightOutlines([
      { kind: "box", x: 0.5, y: 0, width: 0.5, height: 1, blocks: "light" },
      { kind: "chain", points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }], loop: false, blocks: "physicsAndLight" },
      { kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "physics" },
    ], frame);
    expect(outlines).toEqual([
      { closed: true, points: [0, 0, 1, 0, 1, 1, 0, 1] },
      { closed: false, points: [-1, 1, 0, 0.5] },
    ]);
  });
});

describe("editing helpers", () => {
  it("duplicates a shape right after it, in the same place, up to the shape limit", () => {
    const shapes: Collision2D = [
      { kind: "polygon", points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.5, y: 0.9 }], blocks: "physics" },
      { kind: "circle", x: 0.5, y: 0.5, radius: 0.2, blocks: "light" },
    ];
    const next = duplicateCollision2DShape(shapes, 0)!;
    expect(next.map((shape) => shape.kind)).toEqual(["polygon", "polygon", "circle"]);
    expect(next[1]).toEqual(shapes[0]);
    (next[1] as Extract<Collision2DShape, { kind: "polygon" }>).points[0]!.x = 0.4;
    expect((shapes[0] as Extract<Collision2DShape, { kind: "polygon" }>).points[0]!.x).toBe(0.1);
    expect(duplicateCollision2DShape(shapes, 2)).toBeNull();
    const full: Collision2D = Array.from({ length: COLLISION_2D_SHAPE_LIMIT }, () => ({ kind: "circle", x: 0.5, y: 0.5, radius: 0.1, blocks: "physics" }));
    expect(duplicateCollision2DShape(full, 0)).toBeNull();
    expect(duplicateCollision2DShape(full.slice(1), 0)).toHaveLength(COLLISION_2D_SHAPE_LIMIT);
  });

  const box: Collision2DBox = { kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physicsAndLight" };

  it("resizes a box from a handle and keeps it inside the host", () => {
    expect(resizeCollision2DBox(box, "e", { x: 0.9, y: 0.5 }, { x: 0.75, y: 0.5 })).toMatchObject({ x: 0.25, width: 0.65 });
    expect(resizeCollision2DBox(box, "nw", { x: -1, y: 0.1 }, { x: 0.25, y: 0.25 })).toMatchObject({ x: 0, y: 0.1, width: 0.75, height: 0.65 });
    // A west handle dragged past the east edge stops at the minimum width.
    expect(resizeCollision2DBox(box, "w", { x: 0.95, y: 0.5 }, { x: 0.25, y: 0.5 }).width).toBeCloseTo(0.001);
    expect(resizeCollision2DBox(box, "move", { x: 1, y: 1 }, { x: 0.5, y: 0.5 })).toMatchObject({ x: 0.5, y: 0.5 });
  });

  it("moves a chain only as far as keeps every point in the host", () => {
    const chain: Collision2DShape = { kind: "chain", points: [{ x: 0.1, y: 0.5 }, { x: 0.6, y: 0.5 }], loop: false, blocks: "physics" };
    expect(roundPoints((moveCollision2DShape(chain, 0.6, -0.1) as { points: Array<{ x: number; y: number }> }).points))
      .toEqual([{ x: 0.5, y: 0.4 }, { x: 1, y: 0.4 }]);
  });

  it("inserts and removes points within the shape's limits", () => {
    const triangle: Collision2DShape = { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], blocks: "light" };
    const square = insertCollision2DPoint(triangle, 1, { x: 1, y: 1 });
    expect(square.points).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    expect(removeCollision2DPoint(square, 2)).toEqual(triangle);
    // A polygon keeps three points; a looped chain that drops to two stops looping.
    expect(removeCollision2DPoint(triangle, 0)).toBe(triangle);
    const loop: Collision2DShape = { kind: "chain", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], loop: true, blocks: "light" };
    expect(removeCollision2DPoint(loop, 2)).toEqual({ ...loop, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], loop: false });
  });

  it("finds the nearest edge, the closing one included for a polygon, and hit-tests shapes", () => {
    const triangle: Collision2DShape = { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], blocks: "light" };
    expect(nearestCollision2DEdge(triangle, { x: -0.1, y: 0.5 })).toMatchObject({ index: 2, point: { x: 0, y: 0.5 } });
    expect(collision2DShapeContains(triangle, { x: 0.2, y: 0.2 })).toBe(true);
    expect(collision2DShapeContains(triangle, { x: 0.8, y: 0.8 })).toBe(false);
    const chain: Collision2DShape = { kind: "chain", points: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], loop: false, blocks: "light" };
    expect(collision2DShapeContains(chain, { x: 0.5, y: 0.51 })).toBe(true);
    expect(collision2DShapeContains(chain, { x: 0.5, y: 0.6 })).toBe(false);
    expect(collision2DShapeContains({ kind: "circle", x: 0.5, y: 0.5, radius: 0.1, blocks: "light" }, { x: 0.55, y: 0.5 })).toBe(true);
  });
});

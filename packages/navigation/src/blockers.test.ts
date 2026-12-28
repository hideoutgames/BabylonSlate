import { mergeNavBakeMeshes } from "./geometry";
import { describe, expect, it } from "vitest";
import {
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  recastWallsFromXyChains,
  solidBlockerMesh,
  staticBlockerBakeParts,
  xyBoundsFromActors,
} from "./blockers";
import { NAV_UNITS_PER_METRE } from "./types";

/** Lengths below are written in metres and scaled to world units (centimetres). */
const M = NAV_UNITS_PER_METRE;

/** Min/max of a flat xyz array on each axis. */
function extents(positions: ArrayLike<number>): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 1) {
    min[i % 3] = Math.min(min[i % 3]!, positions[i]!);
    max[i % 3] = Math.max(max[i % 3]!, positions[i]!);
  }
  return { min, max };
}

describe("solidBlockerMesh", () => {
  it("emits a closed box that Recast can voxelise as a carve", () => {
    const mesh = solidBlockerMesh({
      kind: "box",
      pose: { x: 0, y: M, z: 0 },
      size: { x: 2 * M, y: 2 * M, z: 2 * M },
    });
    expect(mesh.positions.length).toBeGreaterThanOrEqual(8 * 3);
    expect(mesh.indices.length).toBeGreaterThanOrEqual(12 * 3);
  });

  it.each(["box", "cylinder"] as const)("winds a %s's faces outward, caps included", (kind) => {
    const { positions, indices } = solidBlockerMesh({ kind, pose: { x: 0, y: 0, z: 0 }, size: { x: 2 * M, y: 2 * M, z: 2 * M } });
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => [0, 1, 2].map((axis) => positions[indices[i + corner]! * 3 + axis]!)) as [number[], number[], number[]];
      const [u, v] = [b, c].map((point) => point.map((value, axis) => value - a[axis]!)) as [number[], number[]];
      const normal = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      // Away from the middle, which is the origin.
      expect(normal.reduce((sum, value, axis) => sum + value * (a[axis]! + b[axis]! + c[axis]!), 0)).toBeGreaterThan(0);
    }
  });

  it("emits a cylinder whose X/Z sizes are diameters", () => {
    const mesh = solidBlockerMesh({
      kind: "cylinder",
      pose: { x: M, y: 0, z: M },
      size: { x: 2 * M, y: 2 * M, z: 4 * M },
    });
    const { min, max } = extents(mesh.positions);
    expect(min[0]).toBeCloseTo(0, 3);
    expect(max[0]).toBeCloseTo(2 * M, 3);
    expect(max[2]! - min[2]!).toBeCloseTo(4 * M, 3);
    expect(max[1]! - min[1]!).toBeCloseTo(2 * M, 3);
  });
});

describe("2D bake remap", () => {
  it("builds a Recast XZ walkable quad from an XY bounds", () => {
    const quad = recastWalkableQuadFromXy({ minX: -5 * M, minY: -5 * M, maxX: 5 * M, maxY: 5 * M });
    expect(quad.indices).toEqual([0, 3, 2, 0, 2, 1]);
    expect(quad.positions[1]).toBe(0);
    expect(quad.positions[4]).toBe(0);
  });

  it("extrudes XY collision chains into Recast XZ walls", () => {
    const walls = recastWallsFromXyChains(
      [{ points: [{ x: 0, y: 0 }, { x: 4 * M, y: 0 }], loop: false }],
      2 * M,
    );
    expect(walls.positions.length).toBeGreaterThan(9);
    expect(walls.indices.length).toBeGreaterThanOrEqual(6);
  });

  it("extrudes a diagonal edge along the edge, not as its bounding box", () => {
    const walls = recastWallsFromXyChains(
      [{ points: [{ x: 0, y: 0 }, { x: 4 * M, y: 4 * M }], loop: false }],
      2 * M,
    );
    for (let i = 0; i < walls.positions.length; i += 3) {
      // Recast (x, _, z) is world (x, y); every corner sits half a wall from y = x.
      const distance = Math.abs(walls.positions[i]! - walls.positions[i + 2]!) / Math.SQRT2;
      expect(distance).toBeCloseTo(0.4 * M, 3);
    }
  });
});

describe("staticBlockerBakeParts", () => {
  const blocker = (
    properties: Record<string, unknown>,
    position: [number, number, number] = [M, 2 * M, 3 * M],
    scale?: [number, number, number],
  ) => ({
    transform: { position, ...(scale ? { scale } : {}) },
    components: [{ classId: "NavMeshBlockerComponent", properties }],
  });

  it("skips dynamic blockers of either area", () => {
    expect(staticBlockerBakeParts([blocker({ dynamic: true, kind: "box" }), blocker({ dynamic: true, area: "cost", kind: "box" })], "xz")).toEqual([]);
  });

  it("gives a static Cost blocker's volume with its price, which closes no ground", () => {
    const scale: [number, number, number] = [2, 2, 2];
    const [cost, plain] = ["cost", "unwalkable"].map((area) => staticBlockerBakeParts([blocker({ area, kind: "box", cost: 4 }, undefined, scale)], "xz")[0]!);
    expect(cost).toEqual({ positions: plain!.positions, indices: [], cost: 4 });
    expect(mergeNavBakeMeshes([cost!])).toEqual({ positions: [], indices: [], blockers: [], costAreas: [{ points: plain!.positions, cost: 4 }] });
  });

  it("drops static blockers whose AABB misses bake bounds", () => {
    const parts = staticBlockerBakeParts(
      [
        blocker({ kind: "box" }, [0, M, 0], [2, 2, 2]),
        blocker({ kind: "box" }, [40 * M, M, 0], [2, 2, 2]),
      ],
      "xz",
      {
        min: { x: -2 * M, y: -2 * M, z: -2 * M },
        max: { x: 2 * M, y: 4 * M, z: 2 * M },
      },
    );
    expect(parts).toHaveLength(1);
  });

  it("remaps a blocker's pose on the X/Y plane onto Recast XZ with fixed height", () => {
    const parts = staticBlockerBakeParts(
      [blocker({ kind: "cylinder" }, [4 * M, 6 * M, 9 * M], [2, 3, 5])],
      "xy",
    );
    expect(parts).toHaveLength(1);
    // worldToRecast maps XY → XZ; Y becomes wall mid-height (1 m).
    expect(parts[0]!.positions.length).toBeGreaterThan(9);
  });

  it("keeps a blocker's pose and scale axes on the X/Z plane", () => {
    const parts = staticBlockerBakeParts(
      [blocker({ kind: "box" }, [M, 2 * M, 3 * M], [4, 5, 6])],
      "xz",
    );
    expect(parts).toHaveLength(1);
    expect(parts[0]!.positions.length).toBeGreaterThanOrEqual(8 * 3);
  });

  it("bakes a parented blocker at its world pose", () => {
    const quarterTurn = [0, Math.SQRT1_2, 0, Math.SQRT1_2] as [number, number, number, number];
    const parts = staticBlockerBakeParts(
      [
        { id: "door", parentId: "frame", transform: { position: [M, 0, 0] }, components: [
          { classId: "NavMeshBlockerComponent", properties: { kind: "box" } },
        ] },
        { id: "frame", parentId: null, transform: { position: [10 * M, 0, 0], rotation: quarterTurn, scale: [2, 2, 2] },
          components: [] },
      ],
      "xz",
    );
    // The child's local X turns onto -Z and doubles: center (10, 0, -2) m, size 2 m.
    const { min, max } = extents(parts[0]!.positions);
    expect(min).toEqual([expect.closeTo(9 * M, 3), expect.closeTo(-M, 3), expect.closeTo(-3 * M, 3)]);
    expect(max).toEqual([expect.closeTo(11 * M, 3), expect.closeTo(M, 3), expect.closeTo(-M, 3)]);
  });

  it("turns a blocker on the X/Y plane with its Z rotation, not mirrored", () => {
    const angle = Math.PI / 6;
    const parts = staticBlockerBakeParts(
      [{
        transform: { position: [0, 0, 0], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], scale: [4, 1, 1] },
        components: [{ classId: "NavMeshBlockerComponent", properties: { kind: "box" } }],
      }],
      "xy",
    );
    const positions = parts[0]!.positions;
    let farthest = 0;
    for (let i = 3; i < positions.length; i += 3) {
      if (positions[i]! > positions[farthest]!) farthest = i;
    }
    // Local (2, -0.5) m turned 30° counterclockwise lands at world (1.98, 0.57) m, Recast Z = world Y.
    expect(positions[farthest]).toBeCloseTo((2 * Math.cos(angle) + 0.5 * Math.sin(angle)) * M, 3);
    expect(positions[farthest + 2]).toBeCloseTo((2 * Math.sin(angle) - 0.5 * Math.cos(angle)) * M, 3);
    const { min, max } = extents(positions);
    // A 2 m wall, clear of the floor's own cells.
    expect(min[1]).toBeCloseTo(0.4 * M, 3);
    expect(max[1]).toBeCloseTo(2 * M, 3);
  });

  it("culls blockers on the X/Y plane by X and Y only", () => {
    const parts = staticBlockerBakeParts(
      [blocker({ kind: "box" }, [0, 0, 50 * M])],
      "xy",
      { min: { x: -5 * M, y: -5 * M, z: 5 * M }, max: { x: 5 * M, y: 5 * M, z: 10 * M } },
    );
    expect(parts).toHaveLength(1);
  });

  it("rotates bake verts on the X/Z plane by the actor quaternion", () => {
    const identity = staticBlockerBakeParts(
      [blocker({ kind: "box" }, [0, 0, 0], [4, 2, 2])],
      "xz",
    );
    const rotated = staticBlockerBakeParts(
      [
        {
          transform: {
            position: [0, 0, 0],
            rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
            scale: [4, 2, 2],
          },
          components: [{ classId: "NavMeshBlockerComponent", properties: { kind: "box" } }],
        },
      ],
      "xz",
    );
    expect(rotated).toHaveLength(1);
    const maxAbs = (positions: ArrayLike<number>, axis: 0 | 1 | 2) => {
      let max = 0;
      for (let i = axis; i < positions.length; i += 3) {
        max = Math.max(max, Math.abs(positions[i]!));
      }
      return max;
    };
    expect(maxAbs(identity[0]!.positions, 0)).toBeCloseTo(2 * M, 3);
    expect(maxAbs(identity[0]!.positions, 2)).toBeCloseTo(M, 3);
    expect(maxAbs(rotated[0]!.positions, 0)).toBeCloseTo(M, 3);
    expect(maxAbs(rotated[0]!.positions, 2)).toBeCloseTo(2 * M, 3);
  });
});

describe("xyBoundsFromActors", () => {
  it("pads empty actor lists to a centered default bounds", () => {
    expect(xyBoundsFromActors([])).toEqual({
      minX: -8 * M,
      minY: -8 * M,
      maxX: 8 * M,
      maxY: 8 * M,
    });
  });

  it("covers the walls baked on the floor, not only actor origins", () => {
    // 0.8 m thick walls from the origin to x = 30 m and to y = -20 m.
    const wall = recastWallsFromXyChains([
      { points: [{ x: 0, y: 0 }, { x: 30 * M, y: 0 }], loop: false },
      { points: [{ x: 0, y: 0 }, { x: 0, y: -20 * M }], loop: false },
    ], 2 * M);
    expect(xyBoundsFromActors([{ transform: { position: [0, 0, 0] }, components: [] }], [wall])).toEqual({
      minX: expect.closeTo(-8.4 * M, 3),
      minY: expect.closeTo(-28 * M, 3),
      maxX: expect.closeTo(38 * M, 3),
      maxY: expect.closeTo(8.4 * M, 3),
    });
  });

  it("pads actor positions", () => {
    expect(
      xyBoundsFromActors(
        [
          {
            transform: { position: [0, 0, 0] },
            components: [],
          },
          {
            transform: { position: [10 * M, 4 * M, 0] },
            components: [],
          },
        ],
      ),
    ).toEqual({ minX: -8 * M, minY: -8 * M, maxX: 18 * M, maxY: 12 * M });
  });
});

describe("recastMeshesFromCollider2d", () => {
  it("returns empty for missing shape or undersized polylines", () => {
    expect(recastMeshesFromCollider2d({ x: 0, y: 0 }, undefined)).toEqual([]);
    expect(
      recastMeshesFromCollider2d(
        { x: 0, y: 0 },
        { kind: "chain", points: [{ x: 1, y: 1 }] },
      ),
    ).toEqual([]);
  });

  it("builds walls for chain/polygon and solids for circle/box2d", () => {
    const chain = recastMeshesFromCollider2d(
      { x: 1, y: 2 },
      {
        kind: "chain",
        points: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
        ],
      },
    );
    expect(chain).toHaveLength(1);
    expect(chain[0]!.positions.length).toBeGreaterThan(9);

    const polygon = recastMeshesFromCollider2d(
      { x: 0, y: 0 },
      {
        kind: "polygon",
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      },
    );
    expect(polygon).toHaveLength(1);

    const circle = recastMeshesFromCollider2d(
      { x: 3, y: 4 },
      { kind: "circle", radius: 1.5 },
    );
    expect(circle).toHaveLength(1);

    const box = recastMeshesFromCollider2d(
      { x: 0, y: 0 },
      { kind: "box2d", halfExtents: { x: 2, y: 1 } },
    );
    expect(box).toHaveLength(1);
  });

  it("stands a circle over the walk plane at its radius", () => {
    const [circle] = recastMeshesFromCollider2d({ x: 3 * M, y: 4 * M }, { kind: "circle", radius: 1.5 * M });
    const { min, max } = extents(circle!.positions);
    // Walls reach 2 m by default, clear of the floor's own cells.
    expect([min[0], min[1], max[1], max[2]]).toEqual([
      expect.closeTo(1.5 * M, 3), expect.closeTo(0.4 * M, 3), expect.closeTo(2 * M, 3), expect.closeTo(5.5 * M, 3),
    ]);
  });

  it("turns a box by the collider's planar angle", () => {
    const [box] = recastMeshesFromCollider2d(
      { x: M, y: 0, angle: Math.PI / 2 },
      { kind: "box2d", halfExtents: { x: 2 * M, y: 0.5 * M } },
    );
    const { min, max } = extents(box!.positions);
    expect([min[0], max[0], min[2], max[2]]).toEqual([
      expect.closeTo(0.5 * M, 3), expect.closeTo(1.5 * M, 3), expect.closeTo(-2 * M, 3), expect.closeTo(2 * M, 3),
    ]);
  });

  it("bakes a 2D capsule as a stadium along its Y axis", () => {
    const parts = recastMeshesFromCollider2d({ x: 0, y: 0 }, { kind: "capsule2d", radius: 0.25 * M, halfHeight: 0.5 * M });
    const { min, max } = extents(parts.flatMap((part) => Array.from(part.positions)));
    expect(min[0]).toBeCloseTo(-0.25 * M, 3);
    expect(max[0]).toBeCloseTo(0.25 * M, 3);
    expect(min[2]).toBeCloseTo(-0.75 * M, 3);
    expect(max[2]).toBeCloseTo(0.75 * M, 3);
  });
});

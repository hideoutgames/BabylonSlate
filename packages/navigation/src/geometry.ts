import type { NavBakeCostArea } from "./types";

export type NavBakeVertex = { x: number; y: number; z: number };

export type NavBakeMeshPart = {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  transform?: (x: number, y: number, z: number) => NavBakeVertex;
  /** No surface but a NavMesh Blocker's volume, the convex hull of `positions`: nobody walks on it or in it. */
  blocker?: true;
  /** No surface but ground that costs this much to cross: the volume, the convex hull of `positions`, of a Cost blocker. */
  cost?: number;
};

export type NavBakeGeometry = {
  positions: number[];
  indices: number[];
  /** Each blocker's volume as flat x, y, z points (`NavBakeMeshPart.blocker`). */
  blockers: number[][];
  costAreas: NavBakeCostArea[];
};

function worldPositions(part: NavBakeMeshPart): number[] {
  const positions: number[] = [];
  for (let i = 0; i + 2 < part.positions.length; i += 3) {
    const x = Number(part.positions[i] ?? 0);
    const y = Number(part.positions[i + 1] ?? 0);
    const z = Number(part.positions[i + 2] ?? 0);
    const mapped = part.transform ? part.transform(x, y, z) : { x, y, z };
    positions.push(mapped.x, mapped.y, mapped.z);
  }
  return positions;
}

/** Concatenate world-space triangles for Recast generate, with the blockers' volumes beside them. */
export function mergeNavBakeMeshes(
  parts: readonly NavBakeMeshPart[],
): NavBakeGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const blockers: number[][] = [];
  const costAreas: NavBakeCostArea[] = [];
  for (const part of parts) {
    const points = worldPositions(part);
    if (part.blocker) {
      blockers.push(points);
      continue;
    }
    if (part.cost !== undefined) {
      costAreas.push({ points, cost: part.cost });
      continue;
    }
    const vertexOffset = positions.length / 3;
    for (const value of points) positions.push(value);
    for (let i = 0; i < part.indices.length; i += 1) {
      indices.push(Number(part.indices[i] ?? 0) + vertexOffset);
    }
  }
  return { positions, indices, blockers, costAreas };
}

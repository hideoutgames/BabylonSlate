import { Raw } from "@recast-navigation/core";
import { coarseTriangles, type NavTriangles } from "./coarse-triangles";
import type { NavTileBuilder } from "./tile-builder";
import type { NavTileInput } from "./tile-input";
import { NavMeshSource, NavTriangleIndex } from "./tile-model";

/** A made-up hill of this many squares along each side, two triangles each: more than any copy keeps. */
const HILL = 48;
/** Copies of the hill along each side of the made-up tile. */
const HILLS = 6;

/** The hill, one unit wide. */
function hill(): NavTriangles {
  const positions = new Float32Array((HILL + 1) ** 2 * 3), indices = new Uint32Array(HILL * HILL * 6);
  let vertex = 0, corner = 0;
  for (let z = 0; z <= HILL; z++) for (let x = 0; x <= HILL; x++) {
    positions[vertex++] = x / HILL;
    positions[vertex++] = 0.4 * Math.sin(x / HILL * Math.PI) * Math.sin(z / HILL * Math.PI);
    positions[vertex++] = z / HILL;
  }
  for (let z = 0; z < HILL; z++) for (let x = 0; x < HILL; x++) {
    const a = z * (HILL + 1) + x;
    for (const at of [a, a + HILL + 1, a + 1, a + 1, a + HILL + 1, a + HILL + 2]) indices[corner++] = at;
  }
  return { positions, indices, normals: null };
}

/**
 * Does once what a tile among dense Models takes, on a made-up one that is thrown away: a Model's copy and its index, the
 * gathering of the triangles and every step of Recast. What is compiled and allocated on first use is so before the game
 * runs. `side` is a tile's, `cell` a cell's, in world units.
 */
export function* warmUpTile(builder: NavTileBuilder, input: NavTileInput, start: number, side: number, cell: number): Generator<void, void, unknown> {
  const wide = side / HILLS, mesh = hill(), reach = cell / wide;
  const copy = yield* coarseTriangles(mesh, [reach, reach, reach]);
  yield;
  const index = yield* NavTriangleIndex.make(copy ?? mesh);
  yield;
  input.clear();
  for (let z = 0; z < HILLS; z++) for (let x = 0; x < HILLS; x++) {
    const at = [start + x * wide, 0, start + z * wide], world = [wide, 0, 0, 0, wide, 0, 0, 0, wide, ...at], local = [1 / wide, 0, 0, 0, 1 / wide, 0, 0, 0, 1 / wide, ...at.map((value) => -value / wide)];
    new NavMeshSource(index, world, local).write(input, start, start, start + side, start + side);
  }
  const tile = builder.build(input, 0, 0, 0, wide);
  input.clear();
  if (!tile || tile === "polygons") return;
  // No mesh took its bytes.
  tile.isView = false;
  Raw.destroy(tile);
}

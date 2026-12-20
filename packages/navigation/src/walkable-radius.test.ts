import { beforeAll, describe, expect, it } from "vitest";
import { mergeNavBakeMeshes } from "./geometry";
import { solidBlockerMesh } from "./blockers";
import { generateNavMesh } from "./bake";
import { createNavigationBackend, initNavigation } from "./recast-backend";
import { DEFAULT_NAV_MESH_SETTINGS } from "./types";

/** World units are centimetres. A 20 m square floor split by a wall along X = 0 with one doorway `gap` wide at Z = 0. */
function walledFloor(gap: number) {
  const half = 1000, wall = (from: number, to: number) => solidBlockerMesh({
    kind: "box", pose: { x: 0, y: 100, z: (from + to) / 2 }, size: { x: 100, y: 200, z: to - from },
  });
  return mergeNavBakeMeshes([
    { positions: [-half, 0, -half, half, 0, -half, half, 0, half, -half, 0, half], indices: [0, 3, 2, 0, 2, 1] },
    // The wall runs to the floor's edges, so the doorway is the only way across.
    wall(-half - 100, -gap / 2), wall(gap / 2, half + 100),
  ]);
}

/** Whether an agent can walk from one side of the wall to the other, as the NavMesh's defaults bake it. */
async function crosses(gap: number): Promise<boolean> {
  const nav = createNavigationBackend();
  try {
    nav.importNavMesh(await generateNavMesh({ ...walledFloor(gap), settings: DEFAULT_NAV_MESH_SETTINGS }));
    const path = nav.findPath({ x: -600, y: 0, z: 0 }, { x: 600, y: 0, z: 0 });
    return path.length > 1 && Math.abs(path.at(-1)!.x - 600) < 30;
  } finally { nav.dispose(); }
}

describe("the default Walkable Radius", () => {
  beforeAll(async () => { await initNavigation(); });

  // Walkable Radius 50 rounds up to 3 cells of 20 (60) on each side, so a doorway needs more than about 120.
  it.each([[100, false], [120, false], [160, true], [200, true]])("a %i cm doorway lets an agent through: %s", async (gap, expected) => {
    expect(await crosses(gap)).toBe(expected);
  });
});

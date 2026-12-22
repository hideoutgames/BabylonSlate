import { expect, it } from "vitest";
import { createPhysicsBackend } from "./index";
import { playRoom } from "./test-support/character-rooms";

/**
 * Ten seconds of random running and jumping in each room. Most seeds are rooms where an earlier solver failed: a
 * position that is not a number under two ceilings with one underside, a push right through a mesh wall, a character
 * that stands still along a wall that leans over it, or hangs in the air at a wall made of pieces.
 */
it.each([
  ["3d", [0, 1, 72, 77, 119, 164, 188, 218, 267, 351, 415, 476, 601, 698]],
  ["2d", [0, 1, 2, 3, 6, 7, 8, 9, 10, 11, 12, 153]],
] as const)("a character that runs and jumps at random through %s rooms never gets stuck, inside something or lost", async (kind, seeds) => {
  const faults: string[] = [];
  for (const seed of seeds) {
    const backend = await createPhysicsBackend({ kind, gravity: { x: 0, y: 0, z: 0 } });
    try {
      faults.push(...playRoom(backend, seed, 600));
    } finally {
      backend.dispose();
    }
  }
  expect(faults).toEqual([]);
}, 60_000);

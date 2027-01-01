import { describe, expect, it } from "vitest";
import { noiseSettings } from "@haptic/shader-graph";
import { noiseHelpers } from "./noise-formulas";

describe("the cells of a tiling noise", () => {
  /**
   * The shader's own rule for a cell's place in its tile, worked out as a GPU may: a division by the tile, which is a
   * constant there, is often a multiplication by its 32-bit reciprocal, rounded, and GLSL promises no better.
   */
  function place(cell: number, tile: number): number {
    const source = noiseHelpers(noiseSettings({ properties: { tiling: true } }))[0]!.source;
    const rule = /cell -= tile \* floor\((.*?) \/ tile\);/.exec(source)?.[1];
    if (!rule) throw new Error("The hash takes its cells modulo the tile another way: work that out here.");
    const over = new Function("cell", `return ${rule};`) as (cell: number) => number;
    return cell - tile * Math.floor(Math.fround(Math.fround(over(cell)) * Math.fround(1 / tile)));
  }

  it("stay within it where a GPU divides inexactly, at every tile", () => {
    const wrong = new Set<number>();
    for (let tile = 1; tile <= 600; tile += 1) for (let turn = -40; turn <= 40; turn += 1) for (const beside of [0, 1, tile - 1])
      if (place(tile * turn + beside, tile) !== beside % tile) wrong.add(tile);
    expect([...wrong]).toEqual([]);
  });
});

import type { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { coveredSprites } from "./test-support/covered-sprites";
import type * as bounds from "./write-bounding-info";

// Unoptimised code makes every object it names, on any version of Node and under coverage alike; what V8 leaves out once
// it has optimised, and where it inlines, differs between them.
afterAll(neverOptimize());

/** What writes the bounds of a batch in place of `writeBoundingInfo`, to see that the count finds it. */
const write = vi.hoisted(() => ({ instead: null as typeof bounds.writeBoundingInfo | null }));
vi.mock("./write-bounding-info", async (importOriginal) => {
  const { writeBoundingInfo } = await importOriginal<typeof bounds>();
  return { get writeBoundingInfo() { return write.instead ?? writeBoundingInfo; } };
});
afterEach(() => { write.instead = null; });

/** Of Babylon's maths, what gives its answer in a vector or matrix it is handed, or reads a field. */
const IN_PLACE = /^(get |set |copyFrom|equals|.*(ToRef|InPlace) )/;

/** What the plan makes in two turns, anew for two views: every object by its maker, and the functions of Babylon's maths that hand back a fraction. */
function made(images: number): { objects: string[]; fractions: string[] } {
  const { turn, dispose } = coveredSprites(images);
  try {
    const { objects, numbers } = tracedAllocations(() => { turn(); turn(); }, 4);
    const maths = [...numbers.keys()].filter((maker) => maker.endsWith("(math.vector.pure.js)"));
    expect(maths.length).toBeGreaterThan(5);
    return { objects: [...objects.keys()].sort(), fractions: maths.filter((maker) => !IN_PLACE.test(maker)).sort() };
  } finally { dispose(); }
}

describe.each([["one image", 1], ["two images by turns, so that each draw over what fades changes its image", 2]])("the plan, made anew for two views by turns, of %s", (_name, images) => {
  // V8 makes an object of a fraction that a function gives back wherever it does not inline that function.
  it("makes no object, however briefly it lives, and has no function of Babylon's maths hand back a fraction", () => {
    expect(made(images)).toEqual({ objects: [], fractions: [] });
  }, 30_000);

  const sphere = (radius: (min: Vector3, max: Vector3) => number): typeof bounds.writeBoundingInfo => ({ boundingBox, boundingSphere }: BoundingInfo, min, max, world) => {
    boundingBox.reConstruct(min, max, world);
    boundingSphere.radius = radius(min, max);
    boundingSphere._update(world);
  };
  it.each<[string, (min: Vector3, max: Vector3) => number, { objects: string[]; fractions: string[] }]>([
    ["a distance from Babylon", (min, max) => Vector3.Distance(min, max) / 2, { objects: [], fractions: ["Distance (math.vector.pure.js)", "DistanceSquared (math.vector.pure.js)"] }],
    ["a vector for the difference", (min, max) => max.subtract(min).x, { objects: ["subtract (math.vector.pure.js)"], fractions: ["Vector3 (math.vector.pure.js)", "subtract (math.vector.pure.js)"] }],
    ["an object of three numbers", function reach(min, max) { const size = { x: max.x - min.x, y: max.y - min.y }; return size.x + size.y; }, { objects: ["reach (sprite-cover-temporaries.test.ts)"], fractions: [] }],
  ])("would show %s made for each draw and dropped", (_what, radius, shown) => {
    write.instead = sphere(radius);
    expect(made(images)).toEqual(shown);
  }, 30_000);
});

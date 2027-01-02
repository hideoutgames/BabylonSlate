import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, describe, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

/** Every object that a control whose value a game moves makes, however briefly it lives, at each change. */
describe("what a changing 2D control makes", () => {
  const { engine, scene } = createTestEngine();
  afterAll(() => { scene.dispose(); engine.dispose(); });

  const change = (classId: string, of: (step: number) => number) => {
    const properties = (step: number) => ({ width: 200, height: 40, value: of(step) });
    const control = uiControl2DMesh(createUIControl2DMesh(scene, classId, { classId, properties: properties(0) }))!;
    let step = 0, joined = 0;
    const observer = scene.onNewMeshAddedObservable.add(() => { joined += 1; });
    const made = [...tracedAllocations(() => { step += 1; control.update({ classId, properties: properties(step) }); }).objects].sort((a, b) => b[1] - a[1]);
    scene.onNewMeshAddedObservable.remove(observer);
    return { joined, count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.map(([maker, count]) => `${count} ${maker}`).join("\n") };
  };

  // Each limit is the count rounded up to a tenth, the mean of twenty changes: the Map that has the letters in the order of
  // their last use gets another table in some of them, the same ones at every run, which gives the fraction.
  // One more object at a change is over it.
  it("rewrites a number with the meshes it has, and with few objects", () => {
    const { joined, count, makers } = change("2DNumericInputComponent", (step) => 12 + (step % 2) * 31);
    expect(joined).toBe(0);
    expect(count, makers).toBeLessThanOrEqual(215.2);
  });

  it("moves a bar with few objects", () => {
    const { joined, count, makers } = change("2DProgressBarComponent", (step) => 0.4 + (step % 2) * 0.25);
    expect(joined).toBe(0);
    expect(count, makers).toBeLessThanOrEqual(16);
  });
});

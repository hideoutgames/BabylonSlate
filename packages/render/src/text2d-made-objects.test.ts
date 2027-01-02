import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { afterAll, describe, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { createText2DMesh, text2DRedraw } from "./text2d-mesh";

// Every object the code names is made, on any version of Node and under coverage alike.
afterAll(neverOptimize());

/** Every object that a text a game rewrites makes, however briefly it lives: a score that counts pays it at each change. */
describe("what a changing 2D Text makes", () => {
  const { engine, scene } = createTestEngine();
  afterAll(() => { scene.dispose(); engine.dispose(); });

  const objects = (run: () => void) => {
    const made = [...tracedAllocations(run).objects].sort((a, b) => b[1] - a[1]);
    return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.map(([maker, count]) => `${count} ${maker}`).join("\n") };
  };
  const rewritten = (text: Mesh, of: (step: number) => Record<string, unknown>) => {
    let step = 0;
    return objects(() => { step += 1; text2DRedraw(text, of(step))!.apply(); });
  };

  // Each limit is the count rounded up to a tenth, the mean of twenty changes: the Map that has the letters in the order of
  // their last use gets another table in some of them, the same ones at every run, which gives the fraction.
  // One more object at a change, or for a letter, is over it.
  it("finds and lays out ten letters it has drawn before with few objects", () => {
    const of = (step: number) => ({ text: step % 2 ? "Score 1234" : "Score 4321", size: 32, renderer: "bitmap" });
    const { count, makers } = rewritten(createText2DMesh(scene, "score", of(0)), of);
    expect(count, makers).toBeLessThanOrEqual(281.4);
  });

  it("makes as many for each more letter, whatever it looks like", () => {
    const of = (letters: number) => (step: number) => ({ text: (step % 2 ? "12345678" : "87654321").repeat(letters / 8), size: 32, bold: true, outline: 2, color: [1, 0.5, 0], outlineColor: [0, 0, 1], renderer: "bitmap" });
    const few = rewritten(createText2DMesh(scene, "few", of(8)(0)), of(8)), many = rewritten(createText2DMesh(scene, "many", of(40)(0)), of(40));
    expect((many.count - few.count) / 32, many.makers).toBeLessThanOrEqual(11.3);
  });
});

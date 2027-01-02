import { afterAll, describe, expect, it } from "vitest";
import { createDefaultInputMappings, InputResolver, type RawInputEvent } from "@haptic/input";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";

const optimizeAgain = neverOptimize();
afterAll(optimizeAgain);

/** What one call of `run` makes, with who makes it, once everything it keeps is made. */
function madeBy(run: () => void): { count: number; makers: string } {
  for (let call = 0; call < 12; call += 1) run();
  const made = [...tracedAllocations(run, 16).objects].sort((a, b) => b[1] - a[1]);
  return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.map(([who, count]) => `${count} ${who}`).join("\n") };
}

describe("what a tick's input makes", () => {
  const NONE: readonly RawInputEvent[] = [];
  const mappings = createDefaultInputMappings();

  it("is the tick's answer and little else while nothing is pressed", () => {
    const resolver = new InputResolver(mappings);
    const { count, makers } = madeBy(() => { resolver.resolve(NONE, 1 / 60); });
    expect(count, makers).toBeLessThanOrEqual(30);
  });

  it("is little more while a key is held", () => {
    const resolver = new InputResolver(mappings);
    resolver.resolve([{ kind: "key", tick: 0, code: "KeyW", phase: "down" }], 1 / 60);
    expect(Object.values(resolver.resolve(NONE, 1 / 60).axes).some((value) => value !== 0)).toBe(true);
    const { count, makers } = madeBy(() => { resolver.resolve(NONE, 1 / 60); });
    expect(count, makers).toBeLessThanOrEqual(30);
  });
});

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PATHS = fileURLToPath(new URL("./test-support/allocation-paths.mjs", import.meta.url));

/** What the helper reads in a process with these V8 flags. */
const readings = (...flags: string[]): Record<"fractions" | "settling" | "number" | "object" | "string", number> =>
  JSON.parse(execFileSync(process.execPath, [...flags, PATHS], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" }, stdio: ["ignore", "pipe", "ignore"] }));

describe("allocatedBytesPerCall", () => {
  // A busy machine gives V8's compiler thread no time: here it takes 1.5 seconds for each function, longer than the readings.
  it.each([["in time", []], ["late", ["--concurrent-recompilation-delay=1500"]]])("tells a path that allocates from one that does not when V8 optimises %s", (_when, flags) => {
    const { fractions, settling, number, object, string } = readings(...flags);
    expect(fractions).toBeLessThan(1);
    expect(settling).toBeLessThan(1);
    expect(number).toBeGreaterThan(15);
    expect(object).toBeGreaterThan(39);
    expect(string).toBeGreaterThan(20);
  }, 20_000);

  it("counts 16 bytes for each fraction that code which is never optimised reads", () => {
    // Both optimising compilers off: a newer V8 takes the path with the second one where only the first is off.
    const { fractions, object } = readings("--no-opt", "--no-maglev");
    expect(fractions).toBeGreaterThan(31);
    expect(fractions).toBeLessThan(34);
    expect(object).toBeGreaterThan(39);
  }, 20_000);
});

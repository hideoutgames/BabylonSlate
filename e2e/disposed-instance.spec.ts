import { expect, test } from "@playwright/test";
import type { runDisposedInstanceProof } from "../apps/editor/src/testing/disposed-instance-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("a mesh shows as it did before it had an instance from the first frame after the instance is disposed, hidden or disabled", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?test=1&disposedInstanceProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __disposedInstanceProof?: unknown }).__disposedInstanceProof === "function");
  for (const ending of ["dispose", "hide", "disable"] as const) for (const shown of [true, false]) for (const plainFirst of [true, false]) {
    const { covered, during, after, copies, compiled } = await page.evaluate(([how, visible, plain]) =>
      (window as unknown as { __disposedInstanceProof: typeof runDisposedInstanceProof }).__disposedInstanceProof(how, visible, plain), [ending, shown, plainFirst] as const);
    const label = `${ending}, the mesh ${shown ? "shown" : "hidden"} before, its plain program ${plainFirst ? "compiled" : "not compiled"}`;
    expect(covered, label).toBeGreaterThan(500);
    expect(during, label).toBeGreaterThan(300);
    expect.soft(after, label).toEqual([0, 0, 0, 0, 0]);
    // Alone, by the instanced program it drew with, so that no frame waits for another.
    expect.soft(copies, label).toBe(1);
    expect.soft(compiled, label).toBe(0);
  }
});
